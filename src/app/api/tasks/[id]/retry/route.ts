import { UnauthorizedError, requireUser } from '@/lib/auth';
import { getOwnedTask, InvalidTaskTransitionError, retryTask, TaskNotFoundError } from '@/lib/tasks/runner';
import { EntitlementError, reserveGradingTaskCredit } from '@/lib/entitlements/service';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const existing = await getOwnedTask(id, user.id);
    // 失败任务重试前重新预占（失败时已返还）；无可用次数 402，不重置任务。
    if (existing.kind === 'grading' && existing.status === 'failed') {
      await reserveGradingTaskCredit(user.id, existing.idempotencyKey);
    }
    const task = await retryTask(id, user.id);
    return Response.json({ task });
  } catch (error) {
    if (error instanceof EntitlementError) {
      return Response.json({ error: '重试批改任务需要可用的报告次数（单篇 99 元，或 90 天 8 篇 699 元）。', code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    if (error instanceof InvalidTaskTransitionError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '暂时无法重试任务，请稍后重试' }, { status: 500 });
  }
}
