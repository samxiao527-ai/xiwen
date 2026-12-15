import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { clearMemories } from '@/lib/memory/service';

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const { cleared, scope } = await clearMemories(user.id, raw);
    return Response.json({ cleared, scope });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法清除学习记忆，请稍后重试' }, { status: 500 });
  }
}
