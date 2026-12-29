import type { NextRequest } from 'next/server';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import { getTrainingConsentStatus, recordTrainingConsent } from '@/lib/account/training-consent';
import { authError } from '@/lib/auth/auth-contract';
import { handleAuthRoute, isAuthRateLimit } from '@/lib/auth/auth-route';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'login', '/api/auth/login', async ({ input, supabase }) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: input.email!, password: input.password! });
    if (error) {
      if (error.code === 'email_not_confirmed') return authError('EMAIL_NOT_CONFIRMED');
      if (isAuthRateLimit(error)) return authError('RATE_LIMITED', 60);
      return authError('INVALID_CREDENTIALS');
    }
    if (!data.user) return authError('AUTH_UNAVAILABLE');
    const revokeSession = async () => {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // 撤销刚建立的会话失败时仍返回错误；未写入同意记录前不得继续使用。
      }
    };
    try {
      const admin = createSupabaseAdminClient();
      // 数据训练条款按登录强制同意：已同意当前版本的老用户直接登录；
      // 未同意（含只同意过旧版本）的用户必须在本次登录勾选，否则撤销刚建立的会话并拒绝登录。
      const status = await getTrainingConsentStatus(admin, data.user.id);
      if (!status.upToDate) {
        if (input.trainingConsent !== CURRENT_TRAINING_TERMS_VERSION) {
          await revokeSession();
          return authError('CONSENT_REQUIRED');
        }
        await recordTrainingConsent(admin, data.user.id, input.trainingConsent);
      }
    } catch {
      await revokeSession();
      return authError('AUTH_UNAVAILABLE');
    }
    return Response.json({ ok: true, next: input.next });
  });
}
