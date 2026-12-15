import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { listMemories, upsertExplicitMemory } from '@/lib/memory/service';

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const includeInvalid = ['1', 'true'].includes(
      new URL(request.url).searchParams.get('includeInvalid') ?? '',
    );
    const memories = await listMemories(user.id, { includeInvalid });
    return Response.json({ memories });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    return Response.json({ error: '暂时无法读取学习记忆，请稍后重试' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const { memory, created } = await upsertExplicitMemory(user.id, raw);
    return Response.json({ memory, created }, { status: created ? 201 : 200 });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '记忆内容过大，请精简后重试' }, { status: 413 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法保存学习记忆，请稍后重试' }, { status: 500 });
  }
}
