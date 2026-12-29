import { createHmac } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkApiRateLimit } from '@/lib/api-rate-limit';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseAdminEnv } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { authError, AuthInputError, parseAuthInput, safeNext, type AuthInput, type AuthInputKind } from './auth-contract';

export const RECOVERY_COOKIE = 'lexora_recovery';

interface AuthRouteContext {
  input: AuthInput;
  request: NextRequest;
  supabase: SupabaseClient;
}

class AuthRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('认证请求过于频繁');
  }
}

export function isAuthRateLimit(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; status?: number };
  return candidate.status === 429 || candidate.code === 'over_email_send_rate_limit' || candidate.code === 'rate_limit_exceeded';
}

export function isExpectedMailOutcome(error: { code?: string; message?: string }): boolean {
  return ['user_already_exists', 'user_not_found', 'email_already_confirmed', 'email_address_already_confirmed'].includes(error.code ?? '')
    || /already registered|already confirmed|user not found/i.test(error.message ?? '');
}

export function buildEmailRedirect(request: NextRequest, next: unknown, consent?: string, trainingConsent?: string): string {
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin;
  const url = new URL('/auth/confirm', origin);
  url.searchParams.set('next', safeNext(next));
  if (consent) url.searchParams.set('consent', consent);
  if (trainingConsent) url.searchParams.set('training_consent', trainingConsent);
  return url.toString();
}

async function checkEmailRateLimit(route: string, email: string): Promise<void> {
  const { serviceRoleKey } = getSupabaseAdminEnv();
  const identity = createHmac('sha256', serviceRoleKey).update(email).digest('hex');
  const result = await checkApiRateLimit(createSupabaseAdminClient(), {
    ip: identity,
    route: `${route}:email`,
    category: 'auth',
    windowSeconds: 15 * 60,
  });
  if (!result.allowed) throw new AuthRateLimitError(result.retryAfterSeconds);
}

export async function handleAuthRoute(
  request: NextRequest,
  kind: AuthInputKind,
  route: string,
  action: (context: AuthRouteContext) => Promise<Response>,
): Promise<Response> {
  try {
    const input = await parseAuthInput(kind, request);
    if (input.email) await checkEmailRateLimit(route, input.email);
    const supabase = await createSupabaseServerClient();
    return await action({ input, request, supabase });
  } catch (error) {
    if (error instanceof AuthInputError) return authError('INVALID_INPUT');
    if (error instanceof AuthRateLimitError) return authError('RATE_LIMITED', error.retryAfterSeconds);
    return authError('AUTH_UNAVAILABLE');
  }
}

export function clearRecoveryCookie(response: NextResponse): NextResponse {
  response.cookies.set(RECOVERY_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}
