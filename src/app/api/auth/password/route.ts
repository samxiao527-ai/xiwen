import { NextResponse, type NextRequest } from 'next/server';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import { getTrainingConsentStatus, recordTrainingConsent } from '@/lib/account/training-consent';
import { authError } from '@/lib/auth/auth-contract';
import { clearRecoveryCookie, handleAuthRoute, RECOVERY_COOKIE } from '@/lib/auth/auth-route';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'password', '/api/auth/password', async ({ input, request, supabase }) => {
    const [{ data, error }, recovery] = await Promise.all([
      supabase.auth.getUser(),
      Promise.resolve(request.cookies.get(RECOVERY_COOKIE)?.value === '1'),
    ]);
    if (error || !data.user || !recovery) return authError('RECOVERY_REQUIRED');
    // 密码恢复成功后会保持登录状态并直接进入产品：未同意当前版本《数据训练条款》的用户
    // 必须在本次重设时勾选同意，否则不更新密码、不写同意记录。
    try {
      const admin = createSupabaseAdminClient();
      const status = await getTrainingConsentStatus(admin, data.user.id);
      if (!status.upToDate) {
        if (input.trainingConsent !== CURRENT_TRAINING_TERMS_VERSION) return authError('CONSENT_REQUIRED');
        await recordTrainingConsent(admin, data.user.id, input.trainingConsent);
      }
    } catch {
      return authError('AUTH_UNAVAILABLE');
    }
    const { error: updateError } = await supabase.auth.updateUser({ password: input.password! });
    if (updateError) {
      if (updateError.code === 'weak_password') return authError('INVALID_INPUT');
      if (updateError.code === 'session_not_found' || updateError.code === 'session_expired') return authError('RECOVERY_REQUIRED');
      return authError('AUTH_UNAVAILABLE');
    }
    return clearRecoveryCookie(NextResponse.json({ ok: true, next: input.next }));
  });
}
