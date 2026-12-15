import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { clearLearningProfile, ProfileConfirmationError } from '@/lib/profile/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function DELETE(request: Request) {
  try {
    const user = await requireUser();
    let raw: unknown = {};
    try {
      raw = await parseJsonBody(request);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) throw error;
    }
    const confirmation = typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>).confirmation
      : undefined;
    const deleted = await clearLearningProfile(createSupabaseAdminClient(), user.id, confirmation);
    return Response.json({ deleted });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof ProfileConfirmationError) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ error: '暂时无法清除学习档案，请稍后重试' }, { status: 500 });
  }
}
