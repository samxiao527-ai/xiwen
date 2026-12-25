import { UnauthorizedError, requireUser } from '@/lib/auth';
import { getOwnedTask, InvalidTaskTransitionError, retryTask, TaskNotFoundError } from '@/lib/tasks/runner';
import { PilotReportAccessError, requirePilotReportAccess } from '@/lib/access/pilot';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const existing = await getOwnedTask(id, user.id);
    // 重试会重新生成报告，必须在所有权校验后重新检查当前试点权限。
    if (existing.kind === 'grading' && existing.status === 'failed') {
      await requirePilotReportAccess(user.id);
    }
    const task = await retryTask(id, user.id);
    return Response.json({ task });
  } catch (error) {
    if (error instanceof PilotReportAccessError) {
      return Response.json({ error: '当前账号未加入机构试点，无法重试详细报告任务；历史报告仍可使用。', code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    if (error instanceof InvalidTaskTransitionError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '暂时无法重试任务，请稍后重试' }, { status: 500 });
  }
}
