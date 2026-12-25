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
import { PilotReportAccessError, requirePilotReportAccess } from '@/lib/access/pilot';

export const maxDuration = 120;

const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const MAX_TASK_UNITS_PER_REQUEST = 10;

class InvalidIdempotencyKeyError extends Error {}

export async function POST(request: Request) {
  let reportId: string | undefined;
  const admin = createSupabaseAdminClient();
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const { idempotencyKey, gradingBody } = extractIdempotencyKey(raw);
    const input = parseGradingInput(gradingBody);
    await requirePilotReportAccess(user.id);
    if (idempotencyKey) return await runIdempotentGrading(input, user.id, idempotencyKey);

    const { essayId, revisionId } = await createRevisionForGrading(admin, input, user.id);
    const pending = await createPendingReport(admin, { revisionId, userId: user.id });
    reportId = pending.reportId;
    const report = await gradeEssay({ ...input, userId: user.id });
    await completeReport(admin, reportId, report);
    return Response.json({ reportId, essayId });
  } catch (error) {
    if (reportId) {
      await failReport(admin, reportId, '生成未通过完整性校验');
    }
    if (error instanceof PilotReportAccessError) {
      return Response.json({ error: '当前账号未加入机构试点，无法生成新的详细报告；历史报告与免费答疑仍可使用。', code: error.code }, { status: error.status });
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
  let task = await createTask({ userId, kind: 'grading', idempotencyKey, input });
  if (task.status === 'complete') {
    return Response.json({ reportId: task.result?.reportId, essayId: task.result?.essayId });
  }
  if (task.status === 'cancelled') {
    return Response.json({ error: '任务已取消，请更换幂等键重新提交', code: 'task_cancelled' }, { status: 409 });
  }
  if (task.status === 'failed') task = await retryTask(task.id, userId);
  for (let guard = 0; guard < MAX_TASK_UNITS_PER_REQUEST && (task.status === 'pending' || task.status === 'running'); guard += 1) {
    task = await runNextTaskUnit(task.id, userId);
  }
  if (task.status === 'complete') {
    return Response.json({ reportId: task.result?.reportId, essayId: task.result?.essayId });
  }
  return Response.json({
    error: '暂时无法完成批改，请稍后重试。你的原文已安全保存。',
    reportId: task.result?.reportId,
  }, { status: 502 });
}
