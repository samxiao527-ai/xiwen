import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { gradeEssay } from '@/lib/grading/service';
import { parseGradingInput, type GradingInput } from '@/lib/grading/schema';
import {
  completeReport,
  createPendingReport,
  createRevisionForGrading,
  failReport,
  RevisionMismatchError,
} from '@/lib/grading/persistence';
import { createTask, retryTask, runNextTaskUnit } from '@/lib/tasks/runner';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  attachReportToReservation,
  commitReportCredit,
  EntitlementError,
  releaseReportCredit,
  reserveAnyReportCredit,
  reserveGradingTaskCredit,
  syncGradingTaskCredit,
  type ReportCreditReservation,
} from '@/lib/entitlements/service';

export const maxDuration = 120;

const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const MAX_TASK_UNITS_PER_REQUEST = 10;

class InvalidIdempotencyKeyError extends Error {}

export async function POST(request: Request) {
  let reportId: string | undefined;
  let reservation: ReportCreditReservation | null = null;
  const admin = createSupabaseAdminClient();
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const { idempotencyKey, gradingBody } = extractIdempotencyKey(raw);
    const input = parseGradingInput(gradingBody);
    if (idempotencyKey) return await runIdempotentGrading(input, user.id, idempotencyKey);

    // 创建 pending 报告前预占：无可用次数直接 402，不建作文/报告。
    reservation = await reserveAnyReportCredit(user.id, `grading-direct:${crypto.randomUUID()}`);
    const { essayId, revisionId } = await createRevisionForGrading(admin, input, user.id);
    const pending = await createPendingReport(admin, { revisionId, userId: user.id });
    reportId = pending.reportId;
    await attachReportToReservation(reservation.reservationId, reservation.attemptToken, reportId);
    const report = await gradeEssay({ ...input, userId: user.id });
    await completeReport(admin, reportId, report);
    await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
    return Response.json({ reportId, essayId });
  } catch (error) {
    // release 幂等：已 committed 的预占调用 release 是空操作，失败路径不会错返还。
    if (reservation) {
      await releaseReportCredit(reservation.reservationId, reservation.attemptToken, 'grading_failed')
        .catch((releaseError) => console.error('[entitlements] 释放预占失败，等待租约过期回收', releaseError));
    }
    if (reportId) {
      await failReport(admin, reportId, '生成未通过完整性校验');
    }
    if (error instanceof EntitlementError) {
      return Response.json({ error: entitlementMessage(error), code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '作文内容过大，请删减后重试' }, { status: 413 });
    if (error instanceof RevisionMismatchError) return Response.json({ error: '修改稿不能改变原作文的卷别或级别，请新建一篇作文' }, { status: 400 });
    if (error instanceof InvalidIdempotencyKeyError) return Response.json({ error: '幂等键格式不正确' }, { status: 400 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法完成批改，请稍后重试。你的原文已安全保存。', reportId }, { status: 502 });
  }
}

function entitlementMessage(error: EntitlementError): string {
  if (error.code === 'no_credit' || error.code === 'grant_expired' || error.code === 'grant_not_found') {
    return '批改作文并生成详细报告需要报告权益：你当前没有可用的报告次数（单篇 99 元，或 90 天 8 篇 699 元）。';
  }
  return '权益状态发生冲突，请刷新后重试。';
}

function extractIdempotencyKey(raw: unknown): { idempotencyKey?: string; gradingBody: unknown } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { gradingBody: raw };
  const { idempotencyKey, ...rest } = raw as Record<string, unknown>;
  if (idempotencyKey === undefined) return { gradingBody: raw };
  if (typeof idempotencyKey !== 'string'
    || idempotencyKey.trim().length === 0
    || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new InvalidIdempotencyKeyError();
  }
  return { idempotencyKey: idempotencyKey.trim(), gradingBody: rest };
}

async function runIdempotentGrading(
  input: GradingInput,
  userId: string,
  idempotencyKey: string,
): Promise<Response> {
  // 预占与任务共用幂等键：重放返回原预占不重复扣；任务已失败时重新预占（失败已返还）。
  // 无可用次数时 EntitlementError 向上抛出，由 POST 统一映射为 402。
  await reserveGradingTaskCredit(userId, idempotencyKey);
  let task = await createTask({ userId, kind: 'grading', idempotencyKey, input });
  if (task.status === 'complete') {
    await syncGradingTaskCredit(userId, idempotencyKey, task);
    return Response.json({ reportId: task.result?.reportId, essayId: task.result?.essayId });
  }
  if (task.status === 'cancelled') {
    await syncGradingTaskCredit(userId, idempotencyKey, task);
    return Response.json({ error: '任务已取消，请更换幂等键重新提交', code: 'task_cancelled' }, { status: 409 });
  }
  if (task.status === 'failed') task = await retryTask(task.id, userId);
  for (let guard = 0; guard < MAX_TASK_UNITS_PER_REQUEST && (task.status === 'pending' || task.status === 'running'); guard += 1) {
    task = await runNextTaskUnit(task.id, userId);
  }
  await syncGradingTaskCredit(userId, idempotencyKey, task);
  if (task.status === 'complete') {
    return Response.json({ reportId: task.result?.reportId, essayId: task.result?.essayId });
  }
  return Response.json({
    error: '暂时无法完成批改，请稍后重试。你的原文已安全保存。',
    reportId: task.result?.reportId,
  }, { status: 502 });
}
