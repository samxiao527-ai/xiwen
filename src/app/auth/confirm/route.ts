import { NextResponse, type NextRequest } from 'next/server';
import { recordConsent } from '@/lib/account/service';
import { CURRENT_TERMS_VERSION, CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import { recordTrainingConsent } from '@/lib/account/training-consent';
import { safeNext } from '@/lib/auth/auth-contract';
import { RECOVERY_COOKIE } from '@/lib/auth/auth-route';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token_hash');
  const type = request.nextUrl.searchParams.get('type');
  const next = request.nextUrl.searchParams.get('next');
  const consent = request.nextUrl.searchParams.get('consent');
  const trainingConsent = request.nextUrl.searchParams.get('training_consent');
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

  // 注册前已强制勾选当前条款与数据训练条款；只记录邮件链接里携带的版本，缺失或旧版本不补记。
  // 落库失败不阻断已验证的注册：通用条款由 ConsentGate 补充同意，数据训练条款在下次登录时重新要求勾选。
  if (consent === CURRENT_TERMS_VERSION || trainingConsent === CURRENT_TRAINING_TERMS_VERSION) {
    const admin = createSupabaseAdminClient();
    if (consent === CURRENT_TERMS_VERSION) {
      try {
        await recordConsent(admin, data.user.id, consent);
      } catch (consentError) {
        console.warn('[account] 注册回调记录同意失败', consentError instanceof Error ? consentError.message : consentError);
      }
    }
    if (trainingConsent === CURRENT_TRAINING_TERMS_VERSION) {
      try {
        await recordTrainingConsent(admin, data.user.id, trainingConsent);
      } catch (trainingError) {
        console.warn('[account] 注册回调记录数据训练条款同意失败', trainingError instanceof Error ? trainingError.message : trainingError);
      }
    }
  }
  return NextResponse.redirect(`${origin}${safeNext(next)}`);
}
