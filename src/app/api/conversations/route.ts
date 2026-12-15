import { requireUser, UnauthorizedError } from '@/lib/auth';
import { listConversations } from '@/lib/chat/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const user = await requireUser();
    const conversations = await listConversations(createSupabaseAdminClient(), user.id);
    return Response.json({ conversations });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    return Response.json({ error: '暂时无法读取对话列表，请稍后重试' }, { status: 500 });
  }
}
