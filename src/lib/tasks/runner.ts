import 'server-only';
import { gradeEssay } from '@/lib/grading/service';
import { isTimeoutError } from '@/lib/ai';
import { serverErrorMetadata, toUserErrorMessage } from '@/lib/ui-errors';
import { parseGradingInput } from '@/lib/grading/schema';
import {
  completeReport,
  createPendingReport,
  createRevisionForGrading,
  failReport,
} from '@/lib/grading/persistence';
import { planAnalysisUnits, runAnalysisUnit } from '@/lib/analysis/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { withTokenUsageAccount } from '@/lib/token-usage/context';
import {
  isTerminalStatus,
  type Task,
  type TaskKind,
  type TaskStatus,
} from './schema';
import {
  createDbTaskStore,
  TaskConflictError,
  type TaskStore,
} from './store';

const DEFAULT_LEASE_MS = 300_000;
const MAX_MODEL_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [30_000, 90_000] as const;

function attemptsUsed(error: unknown): number {
  if (typeof error !== 'object' || error === null) return 1;
  const value = (error as { attemptsUsed?: unknown }).attemptsUsed;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : 1;
}

function retryCount(task: Task): number {
  const value = task.result?._retryCount;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

export interface TaskHandler {
  totalUnits(input: unknown, userId: string): number | null | Promise<number | null>;
  isModelUnit?(unitIndex: number): boolean;
  executeUnit(task: Task, unitIndex: number): Promise<{ stage: string; result: Record<string, unknown> }>;
}

export interface TaskRunnerDependencies {
  store?: TaskStore;
  handlers?: Partial<Record<TaskKind, TaskHandler>>;
  leaseMs?: number;
  now?: () => Date;
}

export type { Task } from './schema';
export { TaskConflictError, InvalidTaskTransitionError, TaskNotFoundError } from './store';

const GRADING_TOTAL_UNITS = 3;

function gradingHandler(): TaskHandler {
  return {
    totalUnits: () => GRADING_TOTAL_UNITS,
    isModelUnit: (unitIndex) => unitIndex === GRADING_TOTAL_UNITS - 1,
    async executeUnit(task, unitIndex) {
      const admin = createSupabaseAdminClient();
      const input = parseGradingInput(task.input);
      const result = (task.result ?? {}) as Record<string, unknown>;

      if (unitIndex === 0) {
        if (result.essayId && result.revisionId) return { stage: 'revision_saved', result: {} };
        const revision = await createRevisionForGrading(admin, input, task.userId, { sourceTaskId: task.id });
        return { stage: 'revision_saved', result: revision };
      }

      if (unitIndex === 1) {
        if (result.reportId) return { stage: 'report_pending', result: {} };
        if (!result.revisionId) throw new Error('任务缺少已保存稿件，无法创建报告');
        const { reportId } = await createPendingReport(admin, {
          revisionId: String(result.revisionId),
          userId: task.userId,
          sourceTaskId: task.id,
        });
        return { stage: 'report_pending', result: { reportId } };
      }

      if (!result.revisionId || !result.reportId) throw new Error('任务缺少报告上下文，无法评分');
      const reportId = String(result.reportId);
      const report = await gradeEssay(
        { ...input, userId: task.userId },
        undefined,
        { previousAttempts: Math.max(0, task.attemptCount - 1) },
      );
      await completeReport(admin, reportId, report);
      return {
        stage: 'complete',
        result: { totalScore: report.totalScore, maxScore: report.maxScore },
      };
    },
  };
}

function defaultHandlers(): Record<TaskKind, TaskHandler> {
  return {
    grading: gradingHandler(),
    cross_essay_analysis: {
      totalUnits: (input, userId) => planAnalysisUnits(createSupabaseAdminClient(), userId, input)
        .then((plan) => plan.totalUnits),
      isModelUnit: (unitIndex) => unitIndex > 0,
      executeUnit: (task, unitIndex) => runAnalysisUnit(task, unitIndex),
    },
  };
}

function resolveDeps(deps: TaskRunnerDependencies) {
  return {
    store: deps.store ?? createDbTaskStore(createSupabaseAdminClient()),
    handlers: { ...defaultHandlers(), ...deps.handlers },
    leaseMs: deps.leaseMs ?? DEFAULT_LEASE_MS,
    now: deps.now ?? (() => new Date()),
  };
}

export async function createTask(
  input: { userId: string; kind: TaskKind; idempotencyKey: string; input: unknown },
  deps: TaskRunnerDependencies = {},
): Promise<Task> {
  const { store, handlers } = resolveDeps(deps);
  const totalUnits = await (handlers[input.kind]?.totalUnits(input.input, input.userId) ?? null);
  return store.insertTask({ ...input, totalUnits });
}

export async function getOwnedTask(taskId: string, userId: string, deps: TaskRunnerDependencies = {}): Promise<Task> {
  const { store } = resolveDeps(deps);
  return store.getOwnedTask(taskId, userId);
}

export async function runNextTaskUnit(taskId: string, userId: string, deps: TaskRunnerDependencies = {}): Promise<Task> {
  const { store, handlers, leaseMs, now } = resolveDeps(deps);
  const current = await store.getOwnedTask(taskId, userId);
  if (isTerminalStatus(current.status)) return current;
  if (current.status === 'pending' && current.leaseExpiresAt && Date.parse(current.leaseExpiresAt) > now().getTime()) {
    return current;
  }

  const handler = handlers[current.kind];
  if (!handler) {
    return store.markFailed(taskId, userId, `不支持的任务类型：${current.kind}`, now());
  }

  const leaseExpiresAt = new Date(now().getTime() + leaseMs);
  const claimed = await store.claimLease(current, leaseExpiresAt, now(), {
    countAttempt: handler.isModelUnit?.(current.completedUnits) ?? true,
  });
  if (!claimed) throw new TaskConflictError();

  try {
    const totalUnits = claimed.totalUnits ?? await handler.totalUnits(claimed.input, claimed.userId);
    if (totalUnits === null || totalUnits <= 0) throw new Error('该任务类型暂不支持执行');
    if (claimed.completedUnits >= totalUnits) {
      return store.saveProgress(taskId, userId, {
        completedUnits: totalUnits,
        stage: 'complete',
        result: claimed.result,
        status: 'complete',
      }, now());
    }
    const unitIndex = claimed.completedUnits;
    // 后台评分/跨作文分析没有 HTTP 请求上下文，仍按任务所属账号归属每次 DeepSeek 调用。
    const outcome = await withTokenUsageAccount(claimed.userId, () => handler.executeUnit(claimed, unitIndex));
    const completedUnits = unitIndex + 1;
    const status: TaskStatus = completedUnits >= totalUnits ? 'complete' : 'running';
    return await store.saveProgress(taskId, userId, {
      completedUnits,
      stage: outcome.stage,
      result: { ...(claimed.result ?? {}), ...outcome.result, _retryCount: 0 },
      status,
    }, now());
  } catch (error) {
    const consumed = attemptsUsed(error);
    const nextAttemptCount = claimed.attemptCount + consumed - 1;
    const retries = retryCount(claimed);
    if (isTimeoutError(error) && retries < 2 && nextAttemptCount < MAX_MODEL_ATTEMPTS) {
      return store.requeue(taskId, userId, {
        attemptCount: nextAttemptCount,
        retryAt: new Date(now().getTime() + RETRY_DELAYS_MS[retries]),
        stage: 'auto_retry',
        result: { ...(claimed.result ?? {}), _retryCount: retries + 1 },
      }, now());
    }

    console.error(`[task] ${claimed.kind} ${taskId} 终态失败`, serverErrorMetadata(error));
    const reportId = claimed.result?.reportId;
    if (claimed.kind === 'grading' && typeof reportId === 'string') {
      await failReport(createSupabaseAdminClient(), reportId, toUserErrorMessage(error, 'grading'));
    }
    return store.markFailed(taskId, userId, toUserErrorMessage(error, claimed.kind === 'grading' ? 'grading' : 'task'), now());
  }
}

export async function retryTask(taskId: string, userId: string, deps: TaskRunnerDependencies = {}): Promise<Task> {
  const { store, now } = resolveDeps(deps);
  return store.retry(taskId, userId, now());
}

export async function cancelTask(taskId: string, userId: string, deps: TaskRunnerDependencies = {}): Promise<Task> {
  const { store, now } = resolveDeps(deps);
  return store.cancel(taskId, userId, now());
}
