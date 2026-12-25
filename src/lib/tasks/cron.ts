import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { PilotReportAccessError, requirePilotReportAccess } from '@/lib/access/pilot';
import { isTerminalStatus, type Task, type TaskKind } from './schema';
import { runNextTaskUnit, TaskConflictError } from './runner';

export const CRON_MAX_TASKS = 4;
export const CRON_MAX_UNITS_PER_TASK = 3;
export const CRON_MAX_UNITS_PER_RUN = 12;

interface TaskCursor {
  id: string;
  userId: string;
  kind: TaskKind;
  idempotencyKey: string;
  completedUnits: number;
  updatedAt: string;
}

export interface TaskCronDependencies {
  listTasks?: (now: Date) => Promise<TaskCursor[]>;
  requireAccess?: (userId: string) => Promise<void>;
  runNextUnit?: (taskId: string, userId: string) => Promise<Task>;
  now?: () => Date;
}

async function listEligibleTasks(now: Date): Promise<TaskCursor[]> {
  const { data, error } = await createSupabaseAdminClient()
    .from('tasks')
    .select('id,user_id,kind,idempotency_key,completed_units,updated_at')
    .in('status', ['pending', 'running'])
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${now.toISOString()}`)
    .order('updated_at', { ascending: true })
    .limit(CRON_MAX_TASKS);
  if (error) throw error;
  return ((data ?? []) as Array<{
    id: string;
    user_id: string;
    kind: TaskKind;
    idempotency_key: string;
    completed_units: number;
    updated_at: string;
  }>).map((row) => ({
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    idempotencyKey: row.idempotency_key,
    completedUnits: row.completed_units,
    updatedAt: row.updated_at,
  }));
}

export async function runTaskCronBatch(deps: TaskCronDependencies = {}) {
  const list = deps.listTasks ?? listEligibleTasks;
  const requireAccess = deps.requireAccess ?? requirePilotReportAccess;
  const runNext = deps.runNextUnit ?? runNextTaskUnit;
  const now = deps.now ?? (() => new Date());

  const candidates = (await list(now())).slice(0, CRON_MAX_TASKS);
  let tasks = 0;
  let units = 0;

  for (const candidate of candidates) {
    if (tasks >= CRON_MAX_TASKS || units >= CRON_MAX_UNITS_PER_RUN) break;
    let completedUnits = candidate.completedUnits;
    let taskUnits = 0;
    while (taskUnits < CRON_MAX_UNITS_PER_TASK && units < CRON_MAX_UNITS_PER_RUN) {
      try {
        if (candidate.kind === 'grading') {
          // cron 与客户端 run 使用同一当前权限闸门，撤销后不能后台绕过。
          await requireAccess(candidate.userId);
        }
        const current = await runNext(candidate.id, candidate.userId);
        if (current.completedUnits <= completedUnits) break;
        completedUnits = current.completedUnits;
        taskUnits += 1;
        units += 1;
        if (isTerminalStatus(current.status)) break;
      } catch (error) {
        if (error instanceof PilotReportAccessError || error instanceof TaskConflictError) break;
        console.error('[cron] 任务单元执行失败', { taskId: candidate.id, kind: candidate.kind, error });
        throw error;
      }
    }
    if (taskUnits > 0) tasks += 1;
  }

  return { tasks, units };
}
