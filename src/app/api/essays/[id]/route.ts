import { z } from 'zod';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { deleteOwnedEssay, EssayNotFoundError } from '@/lib/profile/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const essayId = z.string().uuid().parse(id);
    await deleteOwnedEssay(createSupabaseAdminClient(), essayId, user.id);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof EssayNotFoundError) return Response.json({ error: '作文不存在或无权访问' }, { status: 404 });
    if (error instanceof z.ZodError) return Response.json({ error: '作文标识格式不正确' }, { status: 400 });
    return Response.json({ error: '暂时无法删除作文，请稍后重试' }, { status: 500 });
  }
}
