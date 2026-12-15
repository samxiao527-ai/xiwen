import { UnauthorizedError, requireUser } from '@/lib/auth';
import { getOwnedTask, TaskNotFoundError } from '@/lib/tasks/runner';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const task = await getOwnedTask(id, user.id);
    return Response.json({ task });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    return Response.json({ error: '暂时无法读取任务，请稍后重试' }, { status: 500 });
  }
}
