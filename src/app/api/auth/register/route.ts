import type { NextRequest } from 'next/server';
import { authError, EMAIL_ACCEPTED_MESSAGE } from '@/lib/auth/auth-contract';
import { buildEmailRedirect, handleAuthRoute, isAuthRateLimit, isExpectedMailOutcome } from '@/lib/auth/auth-route';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'register', '/api/auth/register', async ({ input, request, supabase }) => {
    const { data, error } = await supabase.auth.signUp({
      email: input.email!,
      password: input.password!,
      options: { emailRedirectTo: buildEmailRedirect(request, input.next, input.consent, input.trainingConsent) },
    });
    if (error) {
      if (isExpectedMailOutcome(error)) return Response.json({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
      if (isAuthRateLimit(error)) return authError('RATE_LIMITED', 60);
      if (error.code === 'weak_password') return authError('INVALID_INPUT');
      return authError('AUTH_UNAVAILABLE');
    }
    if (data.session) {
      await supabase.auth.signOut({ scope: 'local' });
      return authError('AUTH_UNAVAILABLE');
    }
    return Response.json({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
  });
}
