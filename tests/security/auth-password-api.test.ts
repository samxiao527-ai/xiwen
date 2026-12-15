import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';
import { EMAIL_ACCEPTED_MESSAGE } from '@/lib/auth/auth-contract';

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  resend: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: {
    signUp: mocks.signUp,
    signInWithPassword: mocks.signInWithPassword,
    signOut: mocks.signOut,
    resend: mocks.resend,
    resetPasswordForEmail: mocks.resetPasswordForEmail,
    updateUser: mocks.updateUser,
    getUser: mocks.getUser,
  } }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@/lib/supabase/env', () => ({
  getSupabaseAdminEnv: () => ({ url: 'https://supabase.test', serviceRoleKey: 'test-only-service-key' }),
}));

import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as resend } from '@/app/api/auth/resend-verification/route';
import { POST as recovery } from '@/app/api/auth/recovery/route';
import { POST as password } from '@/app/api/auth/password/route';
import { RECOVERY_COOKIE } from '@/lib/auth/auth-route';

const EMAIL = 'student@example.com';
const PASSWORD = 'correct-horse-battery';

function request(path: string, body: unknown, recoveryCookie = false): NextRequest {
  return {
    headers: new Headers({ 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10, 10.0.0.1' }),
    nextUrl: new URL(`https://app.lexora.test${path}`),
    cookies: { get: (name: string) => recoveryCookie && name === RECOVERY_COOKIE ? { value: '1' } : undefined },
    text: async () => JSON.stringify(body),
  } as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_SITE_URL;
  mocks.rpc.mockResolvedValue({ data: [{ allowed: true, retry_after_seconds: 0 }], error: null });
  mocks.signUp.mockResolvedValue({ data: { user: { id: 'new-user' }, session: null }, error: null });
  mocks.signInWithPassword.mockResolvedValue({ data: { user: { id: 'user' }, session: {} }, error: null });
  mocks.resend.mockResolvedValue({ data: {}, error: null });
  mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  mocks.updateUser.mockResolvedValue({ data: { user: { id: 'user' } }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'no session' } });
});

describe('邮箱密码认证 API', () => {
  it('注册使用服务端生成的验证回调，不泄露用户或会话', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://www.lexora.test';
    const response = await register(request('/api/auth/register', {
      email: ` ${EMAIL.toUpperCase()} `, password: PASSWORD, consent: CURRENT_TERMS_VERSION, next: '//evil.test',
    }));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toEqual({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
    const input = mocks.signUp.mock.calls[0][0];
    expect(input.email).toBe(EMAIL);
    expect(input.password).toBe(PASSWORD);
    const callback = new URL(input.options.emailRedirectTo);
    expect(callback.origin).toBe('https://www.lexora.test');
    expect(callback.pathname).toBe('/auth/confirm');
    expect(callback.searchParams.get('next')).toBe('/chat');
    expect(callback.searchParams.get('consent')).toBe(CURRENT_TERMS_VERSION);
    expect(JSON.stringify(payload)).not.toContain('new-user');
  });

  it('邮箱限流使用 HMAC 身份，不发送邮箱明文或密码', async () => {
    await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD }));
    expect(mocks.rpc).toHaveBeenCalledOnce();
    const [name, args] = mocks.rpc.mock.calls[0];
    expect(name).toBe('check_api_rate_limit');
    expect(args).toMatchObject({ p_route: '/api/auth/login:email', p_category: 'auth', p_window_seconds: 900 });
    expect(args.p_ip).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(args)).not.toContain(EMAIL);
    expect(JSON.stringify(args)).not.toContain(PASSWORD);
  });

  it('限流与服务不可用使用稳定错误', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ allowed: false, retry_after_seconds: 42 }], error: null });
    const limited = await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('42');
    await expect(limited.json()).resolves.toMatchObject({ code: 'RATE_LIMITED' });

    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    const unavailable = await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD }));
    expect(unavailable.status).toBe(503);
    await expect(unavailable.json()).resolves.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
  });

  it('登录成功只返回净化后的 next', async () => {
    const response = await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD, next: '/reports/123' }));
    await expect(response.json()).resolves.toEqual({ ok: true, next: '/reports/123' });
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: PASSWORD });
  });

  it.each([
    ['invalid_credentials', 401, 'INVALID_CREDENTIALS'],
    ['email_not_confirmed', 403, 'EMAIL_NOT_CONFIRMED'],
    ['over_email_send_rate_limit', 429, 'RATE_LIMITED'],
  ])('登录错误 %s 映射为稳定契约', async (code, status, expected) => {
    mocks.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: { code } });
    const response = await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD }));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code: expected });
  });

  it('登录网络异常不暴露服务细节', async () => {
    mocks.signInWithPassword.mockRejectedValue(new Error('secret upstream failure'));
    const response = await login(request('/api/auth/login', { email: EMAIL, password: PASSWORD }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ code: 'AUTH_UNAVAILABLE', message: '认证服务暂时不可用，请稍后重试。' });
  });

  it('重发验证只发送 signup 类型和统一受理结果', async () => {
    const response = await resend(request('/api/auth/resend-verification', { email: EMAIL, consent: CURRENT_TERMS_VERSION }));
    await expect(response.json()).resolves.toEqual({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
    const input = mocks.resend.mock.calls[0][0];
    expect(input).toMatchObject({ type: 'signup', email: EMAIL });
    expect(input.options.emailRedirectTo).toContain('/auth/confirm?');
  });

  it('找回密码对不存在的账号也返回统一受理结果', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: { code: 'user_not_found' } });
    const response = await recovery(request('/api/auth/recovery', { email: EMAIL, next: '/chat?new=1' }));
    await expect(response.json()).resolves.toEqual({ ok: true, message: EMAIL_ACCEPTED_MESSAGE });
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(EMAIL, {
      redirectTo: 'https://app.lexora.test/auth/confirm?next=%2Fchat%3Fnew%3D1',
    });
  });

  it('无 recovery 会话或无专用 Cookie 均不能改密码', async () => {
    const noSession = await password(request('/api/auth/password', { password: PASSWORD }, true));
    expect(noSession.status).toBe(401);
    await expect(noSession.json()).resolves.toMatchObject({ code: 'RECOVERY_REQUIRED' });

    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user' } }, error: null });
    const noCookie = await password(request('/api/auth/password', { password: PASSWORD }));
    expect(noCookie.status).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('合法 recovery 会话更新密码并立刻销毁专用 Cookie', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user' } }, error: null });
    const response = await password(request('/api/auth/password', { password: PASSWORD, next: '/reports/123' }, true));
    await expect(response.json()).resolves.toEqual({ ok: true, next: '/reports/123' });
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: PASSWORD });
    expect(response.headers.get('set-cookie')).toContain(`${RECOVERY_COOKIE}=;`);
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  });

  it('拒绝非 JSON 输入且不触发上游', async () => {
    const bad = { ...request('/api/auth/login', {}), headers: new Headers({ 'content-type': 'text/plain' }) } as NextRequest;
    const response = await login(bad);
    expect(response.status).toBe(400);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
