import type { NextRequest } from 'next/server';
import { authError, EMAIL_ACCEPTED_MESSAGE } from '@/lib/auth/auth-contract';
import { buildEmailRedirect, handleAuthRoute, isAuthRateLimit, isExpectedMailOutcome } from '@/lib/auth/auth-route';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'resend', '/api/auth/resend-verification', async ({ input, request, supabase }) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: input.email!,
      options: { emailRedirectTo: buildEmailRedirect(request, input.next, input.consent, input.trainingConsent) },
    });
    if (error && !isExpectedMailOutcome(error)) {
      return isAuthRateLimit(error) ? authError('RATE_LIMITED', 60) : authError('AUTH_UNAVAILABLE');
    }
    return Response.json({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
  });
}
