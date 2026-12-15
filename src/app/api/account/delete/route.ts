import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { AccountConfirmationError, AccountDeletionInProgressError, requestAccountDeletion } from '@/lib/account/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    let raw: unknown = {};
    try {
      raw = await parseJsonBody(request);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) throw error;
    }
    const body = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
    const { jobId, summary } = await requestAccountDeletion(
      createSupabaseAdminClient(),
      user.id,
      user.email ?? '',
      body.confirmation,
      body.email,
    );
    return Response.json({ deleted: true, jobId, summary });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof AccountConfirmationError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof AccountDeletionInProgressError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: '注销未能完成，已保留进度，请稍后重试' }, { status: 500 });
  }
}
