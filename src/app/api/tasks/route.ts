import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { parseGradingInput } from '@/lib/grading/schema';
import { createTask } from '@/lib/tasks/runner';
import { createTaskSchema } from '@/lib/tasks/schema';

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = createTaskSchema.parse(await parseJsonBody(request));
    if (body.kind === 'grading') parseGradingInput(body.input);
    const task = await createTask({
      userId: user.id,
      kind: body.kind,
      idempotencyKey: body.idempotencyKey,
      input: body.input,
    });
    return Response.json({ task });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法创建任务，请稍后重试' }, { status: 500 });
  }
}
