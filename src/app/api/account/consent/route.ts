import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { ConsentVersionError, getConsentStatus, recordConsent } from '@/lib/account/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const user = await requireUser();
    const status = await getConsentStatus(createSupabaseAdminClient(), user.id);
    return Response.json(status);
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    return Response.json({ error: '暂时无法查询同意状态，请稍后重试' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    let raw: unknown = {};
    try {
      raw = await parseJsonBody(request);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) throw error;
    }
    const version = typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>).termsVersion
      : undefined;
    const consent = await recordConsent(createSupabaseAdminClient(), user.id, version);
    return Response.json({ consent });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof ConsentVersionError) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ error: '暂时无法记录同意，请稍后重试' }, { status: 500 });
  }
}
