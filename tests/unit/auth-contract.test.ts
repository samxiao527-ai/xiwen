import { describe, expect, it } from 'vitest';
import {
  AuthInputError,
  EMAIL_ACCEPTED_MESSAGE,
  authError,
  parseAuthInput,
  safeNext,
} from '@/lib/auth/auth-contract';
import { CURRENT_TERMS_VERSION, CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';

function jsonRequest(body: unknown, init: { contentType?: string; contentLength?: string } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: {
      'content-type': init.contentType ?? 'application/json',
      ...(init.contentLength ? { 'content-length': init.contentLength } : {}),
    },
    body: text,
  });
}

describe('认证输入契约', () => {
  it('规范化邮箱并保留合法密码和站内回跳', async () => {
    await expect(parseAuthInput('login', jsonRequest({
      email: ' Student@Example.COM ', password: 'a'.repeat(10), next: '/chat?new=1',
    }))).resolves.toEqual({ email: 'student@example.com', password: 'a'.repeat(10), next: '/chat?new=1' });
  });

  it.each([
    ['非 JSON', jsonRequest('{}', { contentType: 'text/plain' })],
    ['非法 JSON', jsonRequest('{broken')],
    ['声明超过 16 KiB', jsonRequest('{}', { contentLength: '16385' })],
    ['无效邮箱', jsonRequest({ email: 'bad', password: 'a'.repeat(10) })],
    ['密码过短', jsonRequest({ email: 'a@example.com', password: 'a'.repeat(9) })],
    ['密码过长', jsonRequest({ email: 'a@example.com', password: 'a'.repeat(73) })],
  ])('拒绝%s', async (_name, request) => {
    await expect(parseAuthInput('login', request)).rejects.toBeInstanceOf(AuthInputError);
  });

  it('支持 72 个 Unicode 字符密码', async () => {
    await expect(parseAuthInput('password', jsonRequest({ password: '密'.repeat(72) })))
      .resolves.toEqual({ password: '密'.repeat(72), next: '/chat' });
  });

  it('注册必须同意当前服务条款与数据训练条款版本', async () => {
    const body = { email: 'a@example.com', password: 'a'.repeat(10) };
    await expect(parseAuthInput('register', jsonRequest(body))).rejects.toBeInstanceOf(AuthInputError);
    await expect(parseAuthInput('register', jsonRequest({ ...body, consent: CURRENT_TERMS_VERSION })))
      .rejects.toBeInstanceOf(AuthInputError);
    await expect(parseAuthInput('register', jsonRequest({ ...body, consent: CURRENT_TERMS_VERSION, trainingConsent: '1999-01-01' })))
      .rejects.toBeInstanceOf(AuthInputError);
    await expect(parseAuthInput('register', jsonRequest({ ...body, consent: CURRENT_TERMS_VERSION, trainingConsent: CURRENT_TRAINING_TERMS_VERSION })))
      .resolves.toMatchObject({ consent: CURRENT_TERMS_VERSION, trainingConsent: CURRENT_TRAINING_TERMS_VERSION });
  });

  it('登录可选携带当前数据训练条款同意，版本不符即拒绝', async () => {
    const body = { email: 'a@example.com', password: 'a'.repeat(10) };
    await expect(parseAuthInput('login', jsonRequest(body)))
      .resolves.not.toHaveProperty('trainingConsent');
    await expect(parseAuthInput('login', jsonRequest({ ...body, trainingConsent: CURRENT_TRAINING_TERMS_VERSION })))
      .resolves.toMatchObject({ trainingConsent: CURRENT_TRAINING_TERMS_VERSION });
    await expect(parseAuthInput('login', jsonRequest({ ...body, trainingConsent: '1999-01-01' })))
      .rejects.toBeInstanceOf(AuthInputError);
  });

  it('重发验证可同时携带两份当前条款版本，但不可携带旧版本', async () => {
    const body = { email: 'a@example.com' };
    await expect(parseAuthInput('resend', jsonRequest({ ...body, trainingConsent: CURRENT_TRAINING_TERMS_VERSION })))
      .resolves.toMatchObject({ trainingConsent: CURRENT_TRAINING_TERMS_VERSION });
    await expect(parseAuthInput('resend', jsonRequest({ ...body, consent: CURRENT_TERMS_VERSION, trainingConsent: '1999-01-01' })))
      .rejects.toBeInstanceOf(AuthInputError);
  });

  it('重设密码可选携带当前数据训练条款同意，版本不符即拒绝', async () => {
    const body = { password: 'a'.repeat(10) };
    await expect(parseAuthInput('password', jsonRequest(body)))
      .resolves.not.toHaveProperty('trainingConsent');
    await expect(parseAuthInput('password', jsonRequest({ ...body, trainingConsent: CURRENT_TRAINING_TERMS_VERSION })))
      .resolves.toMatchObject({ trainingConsent: CURRENT_TRAINING_TERMS_VERSION });
    await expect(parseAuthInput('password', jsonRequest({ ...body, trainingConsent: '1999-01-01' })))
      .rejects.toBeInstanceOf(AuthInputError);
  });

  it('未同意数据训练条款的登录返回稳定的 CONSENT_REQUIRED 契约', async () => {
    const response = authError('CONSENT_REQUIRED');
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      code: 'CONSENT_REQUIRED',
      message: '请先阅读并勾选同意《数据训练条款》，再登录。',
    });
  });

  it('合法回跳原样保留', async () => {
    await expect(parseAuthInput('login', jsonRequest({
      email: 'student@example.com', password: 'a'.repeat(10), next: '/reports/123',
    })))
      .resolves.toMatchObject({ next: '/reports/123' });
  });

  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', '/\n.evil.com', '\\evil.com'])('拒绝危险回跳 %s', (next) => {
    expect(safeNext(next)).toBe('/chat');
  });

  it('邮件受理使用统一文案', async () => {
    expect(EMAIL_ACCEPTED_MESSAGE).toBe('如果该邮箱可以接收邮件，我们已发送操作指引，请查收。');
    const response = authError('RATE_LIMITED', 30);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('30');
    await expect(response.json()).resolves.toEqual({ code: 'RATE_LIMITED', message: '操作过于频繁，请稍后重试。' });
  });
});
