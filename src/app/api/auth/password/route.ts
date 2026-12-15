import { NextResponse, type NextRequest } from 'next/server';
import { authError } from '@/lib/auth/auth-contract';
import { clearRecoveryCookie, handleAuthRoute, RECOVERY_COOKIE } from '@/lib/auth/auth-route';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'password', '/api/auth/password', async ({ input, request, supabase }) => {
    const [{ data, error }, recovery] = await Promise.all([
      supabase.auth.getUser(),
      Promise.resolve(request.cookies.get(RECOVERY_COOKIE)?.value === '1'),
    ]);
    if (error || !data.user || !recovery) return authError('RECOVERY_REQUIRED');
    const { error: updateError } = await supabase.auth.updateUser({ password: input.password! });
    if (updateError) {
      if (updateError.code === 'weak_password') return authError('INVALID_INPUT');
      if (updateError.code === 'session_not_found' || updateError.code === 'session_expired') return authError('RECOVERY_REQUIRED');
      return authError('AUTH_UNAVAILABLE');
    }
    return clearRecoveryCookie(NextResponse.json({ ok: true, next: input.next }));
  });
}
