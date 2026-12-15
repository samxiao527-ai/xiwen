import type { NextRequest } from 'next/server';
import { authError } from '@/lib/auth/auth-contract';
import { handleAuthRoute, isAuthRateLimit } from '@/lib/auth/auth-route';

export async function POST(request: NextRequest) {
  return handleAuthRoute(request, 'login', '/api/auth/login', async ({ input, supabase }) => {
    const { error } = await supabase.auth.signInWithPassword({ email: input.email!, password: input.password! });
    if (error) {
      if (error.code === 'email_not_confirmed') return authError('EMAIL_NOT_CONFIRMED');
      if (isAuthRateLimit(error)) return authError('RATE_LIMITED', 60);
      return authError('INVALID_CREDENTIALS');
    }
    return Response.json({ ok: true, next: input.next });
  });
}
