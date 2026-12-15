import { UnauthorizedError, requireUser } from '@/lib/auth';
import { getOwnedTask, runNextTaskUnit, TaskConflictError, TaskNotFoundError } from '@/lib/tasks/runner';
import { isTerminalStatus } from '@/lib/tasks/schema';
import { EntitlementError, reserveGradingTaskCredit, syncGradingTaskCredit } from '@/lib/entitlements/service';

export const maxDuration = 300;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const existing = await getOwnedTask(id, user.id);
    // 执行单元前确保批改任务持有有效预占：无可用次数 402，不推进任何单元。
    if (existing.kind === 'grading' && !isTerminalStatus(existing.status)) {
      await reserveGradingTaskCredit(user.id, existing.idempotencyKey);
    }
    const task = await runNextTaskUnit(id, user.id);
    if (task.kind === 'grading') {
      await syncGradingTaskCredit(user.id, task.idempotencyKey, task);
    }
    return Response.json({ task });
  } catch (error) {
    if (error instanceof EntitlementError) {
      return Response.json({ error: '批改任务需要可用的报告次数（单篇 99 元，或 90 天 8 篇 699 元）。', code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    if (error instanceof TaskConflictError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '暂时无法执行任务，请稍后重试' }, { status: 500 });
  }
}
