import { NextResponse, type NextRequest } from 'next/server';
import { recordConsent } from '@/lib/account/service';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';
import { safeNext } from '@/lib/auth/auth-contract';
import { RECOVERY_COOKIE } from '@/lib/auth/auth-route';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token_hash');
  const type = request.nextUrl.searchParams.get('type');
  const next = request.nextUrl.searchParams.get('next');
  const consent = request.nextUrl.searchParams.get('consent');
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin;
  const invalid = () => NextResponse.redirect(`${origin}/login?auth=invalid`);
  if (!token || (type !== 'signup' && type !== 'recovery')) return invalid();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type });
  if (error || !data.user) return invalid();

  if (type === 'recovery') {
    const target = new URL('/reset-password', origin);
    target.searchParams.set('next', safeNext(next));
    const response = NextResponse.redirect(target);
    response.cookies.set(RECOVERY_COOKIE, '1', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60,
    });
    return response;
  }

  // 注册前已强制同意当前条款；落库失败由 ConsentGate 补充征得同意。
  if (consent === CURRENT_TERMS_VERSION) {
    try {
      await recordConsent(createSupabaseAdminClient(), data.user.id, consent);
    } catch (consentError) {
      console.warn('[account] 注册回调记录同意失败', consentError instanceof Error ? consentError.message : consentError);
    }
  }
  return NextResponse.redirect(`${origin}${safeNext(next)}`);
}
