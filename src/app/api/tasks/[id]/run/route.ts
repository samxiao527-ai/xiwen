import { UnauthorizedError, requireUser } from '@/lib/auth';
import { getOwnedTask, runNextTaskUnit, TaskConflictError, TaskNotFoundError } from '@/lib/tasks/runner';
import { isTerminalStatus } from '@/lib/tasks/schema';
import { PilotReportAccessError, requirePilotReportAccess } from '@/lib/access/pilot';

export const maxDuration = 300;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const existing = await getOwnedTask(id, user.id);
    // 先校验任务所有权，再检查当前试点权限；撤销后不得经 run 继续生成报告。
    if (existing.kind === 'grading' && !isTerminalStatus(existing.status)) {
      await requirePilotReportAccess(user.id);
    }
    const task = await runNextTaskUnit(id, user.id);
    return Response.json({ task });
  } catch (error) {
    if (error instanceof PilotReportAccessError) {
      return Response.json({ error: '当前账号未加入机构试点，无法运行新的详细报告任务；历史报告仍可使用。', code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof TaskNotFoundError) return Response.json({ error: '任务不存在或无权访问' }, { status: 404 });
    if (error instanceof TaskConflictError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '暂时无法执行任务，请稍后重试' }, { status: 500 });
  }
}
