import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { getConversationDetail, ConversationNotFoundError } from '@/lib/chat/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const conversationId = z.string().uuid().parse(id);
    const detail = await getConversationDetail(createSupabaseAdminClient(), user.id, conversationId);
    return Response.json(detail);
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof ConversationNotFoundError) return Response.json({ error: '对话不存在或无权访问' }, { status: 404 });
    if (error instanceof z.ZodError) return Response.json({ error: '对话标识格式不正确' }, { status: 400 });
    return Response.json({ error: '暂时无法读取对话，请稍后重试' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const conversationId = z.string().uuid().parse(id);
    const { title } = z.object({ title: z.string().trim().min(1, '标题不能为空').max(120, '标题不能超过 120 字') }).parse(await parseJsonBody(request));
    const { data, error } = await createSupabaseAdminClient()
      .from('conversations')
      .update({ title })
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return Response.json({ error: '对话不存在或无权访问' }, { status: 404 });
    return Response.json({ id: conversationId, title });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    return Response.json({ error: '暂时无法重命名对话，请稍后重试' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const conversationId = z.string().uuid().parse(id);
    const { data, error } = await createSupabaseAdminClient()
      .from('conversations')
      .delete()
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return Response.json({ error: '对话不存在或无权访问' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof z.ZodError) return Response.json({ error: '对话标识格式不正确' }, { status: 400 });
    return Response.json({ error: '暂时无法删除对话，请稍后重试' }, { status: 500 });
  }
}
