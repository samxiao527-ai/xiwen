import { UnauthorizedError, requireUser } from '@/lib/auth';
import { cancelTask, InvalidTaskTransitionError, TaskNotFoundError } from '@/lib/tasks/runner';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const task = await cancelTask(id, user.id);
    return Response.json({ task });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    if (error instanceof InvalidTaskTransitionError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '暂时无法取消任务，请稍后重试' }, { status: 500 });
  }
}
