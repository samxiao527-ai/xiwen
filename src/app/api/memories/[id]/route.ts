import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { isoDateTimeSchema } from '@/lib/memory/schema';
import {
  deleteMemory,
  MemoryConflictError,
  MemoryNotFoundError,
  updateMemory,
} from '@/lib/memory/service';

interface MemoryRouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: MemoryRouteContext) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const raw = await parseJsonBody(request);
    let expectedUpdatedAt: string | undefined;
    let body: unknown = raw;
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const { expectedUpdatedAt: expected, ...rest } = raw as Record<string, unknown>;
      if (expected !== undefined) {
        if (typeof expected !== 'string' || !isoDateTimeSchema.safeParse(expected).success) {
          return Response.json({ error: '并发校验时间格式不正确' }, { status: 400 });
        }
        expectedUpdatedAt = expected;
      }
      body = rest;
    }
    const memory = await updateMemory(user.id, id, body, { expectedUpdatedAt });
    return Response.json({ memory });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '记忆内容过大，请精简后重试' }, { status: 413 });
    if (error instanceof MemoryNotFoundError) return Response.json({ error: '记忆不存在或无权访问' }, { status: 404 });
    if (error instanceof MemoryConflictError) return Response.json({ error: '记忆已被其他会话修改，请刷新后重试' }, { status: 409 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法更新学习记忆，请稍后重试' }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: MemoryRouteContext) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    await deleteMemory(user.id, id);
    return Response.json({ ok: true, deletedId: id });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof MemoryNotFoundError) return Response.json({ error: '记忆不存在或无权访问' }, { status: 404 });
    return Response.json({ error: '暂时无法删除学习记忆，请稍后重试' }, { status: 500 });
  }
}
