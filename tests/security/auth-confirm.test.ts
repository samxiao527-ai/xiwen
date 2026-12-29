import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { CURRENT_TERMS_VERSION, CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';

const mocks = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  recordConsent: vi.fn(),
  recordTrainingConsent: vi.fn(),
  admin: { marker: 'admin-client' },
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { verifyOtp: mocks.verifyOtp } }),
}));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => mocks.admin }));
vi.mock('@/lib/account/service', () => ({ recordConsent: mocks.recordConsent }));
vi.mock('@/lib/account/training-consent', () => ({ recordTrainingConsent: mocks.recordTrainingConsent }));

import { GET } from '@/app/auth/confirm/route';
import { RECOVERY_COOKIE } from '@/lib/auth/auth-route';

function request(query: string): NextRequest {
  return { nextUrl: new URL(`http://127.0.0.1:7101/auth/confirm?${query}`) } as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_SITE_URL;
  mocks.verifyOtp.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  mocks.recordConsent.mockResolvedValue(undefined);
  mocks.recordTrainingConsent.mockResolvedValue({ termsVersion: CURRENT_TRAINING_TERMS_VERSION, consentedAt: '2026-12-29T00:00:00.000Z' });
});

describe('/auth/confirm 邮件回调', () => {
  it.each(['magiclink', 'invite', 'email_change', ''])('拒绝 %s 类型且不建立会话', async (type) => {
    const response = await GET(request(`token_hash=token&type=${type}`));
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/login?auth=invalid');
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
  });

  it('注册验证记录当前条款并跳转安全站内地址', async () => {
    const response = await GET(request(`token_hash=token&type=signup&consent=${CURRENT_TERMS_VERSION}&training_consent=${CURRENT_TRAINING_TERMS_VERSION}&next=%2Freports%2F123`));
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: 'token', type: 'signup' });
    expect(mocks.recordConsent).toHaveBeenCalledWith(mocks.admin, 'user-1', CURRENT_TERMS_VERSION);
    expect(mocks.recordTrainingConsent).toHaveBeenCalledWith(mocks.admin, 'user-1', CURRENT_TRAINING_TERMS_VERSION);
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/reports/123');
    expect(response.headers.get('set-cookie') ?? '').not.toContain(RECOVERY_COOKIE);
  });

  it('邮件链接未携带当前数据训练条款版本时不补记同意', async () => {
    await GET(request(`token_hash=token&type=signup&consent=${CURRENT_TERMS_VERSION}`));
    expect(mocks.recordConsent).toHaveBeenCalledWith(mocks.admin, 'user-1', CURRENT_TERMS_VERSION);
    expect(mocks.recordTrainingConsent).not.toHaveBeenCalled();

    await GET(request(`token_hash=token&type=signup&consent=${CURRENT_TERMS_VERSION}&training_consent=1999-01-01`));
    expect(mocks.recordTrainingConsent).not.toHaveBeenCalled();
  });

  it('注册验证拒绝站外 next', async () => {
    const response = await GET(request('token_hash=token&type=signup&next=%2F%2Fevil.test'));
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/chat');
  });

  it('条款落库失败不阻断已完成的注册验证', async () => {
    mocks.recordConsent.mockRejectedValue(new Error('database unavailable'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await GET(request(`token_hash=token&type=signup&consent=${CURRENT_TERMS_VERSION}`));
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/chat');
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });

  it('数据训练条款落库失败不阻断已完成的注册验证', async () => {
    mocks.recordTrainingConsent.mockRejectedValue(new Error('database unavailable'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await GET(request(`token_hash=token&type=signup&training_consent=${CURRENT_TRAINING_TERMS_VERSION}`));
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/chat');
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });

  it('recovery 不记录条款，只进入重设页并写短期 HttpOnly Cookie', async () => {
    const response = await GET(request(`token_hash=token&type=recovery&consent=${CURRENT_TERMS_VERSION}&training_consent=${CURRENT_TRAINING_TERMS_VERSION}&next=%2Fchat%3Fnew%3D1`));
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: 'token', type: 'recovery' });
    expect(mocks.recordConsent).not.toHaveBeenCalled();
    expect(mocks.recordTrainingConsent).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/reset-password?next=%2Fchat%3Fnew%3D1');
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${RECOVERY_COOKIE}=1`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Max-Age=600');
    expect(cookie).toContain('SameSite=lax');
  });

  it('无效或过期 token 统一回到失效状态', async () => {
    mocks.verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: 'otp_expired' } });
    const response = await GET(request('token_hash=expired&type=recovery'));
    expect(response.headers.get('location')).toBe('http://127.0.0.1:7101/login?auth=invalid');
    expect(response.headers.get('set-cookie') ?? '').not.toContain(RECOVERY_COOKIE);
  });
});
