import { z } from 'zod';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

export const EMAIL_ACCEPTED_MESSAGE = '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。';
export const MAX_AUTH_BODY_BYTES = 16 * 1024;

export type AuthInputKind = 'register' | 'login' | 'resend' | 'recovery' | 'password';
export type AuthErrorCode = 'INVALID_CREDENTIALS' | 'EMAIL_NOT_CONFIRMED' | 'RATE_LIMITED' | 'INVALID_INPUT' | 'AUTH_UNAVAILABLE' | 'RECOVERY_REQUIRED';

export interface AuthInput {
  email?: string;
  password?: string;
  consent?: string;
  next: string;
}

export class AuthInputError extends Error {
  constructor() {
    super('认证输入无效');
    this.name = 'AuthInputError';
  }
}

export function safeNext(value: unknown): string {
  return typeof value === 'string'
    && value.startsWith('/')
    && !value.startsWith('//')
    && !value.includes('\\')
    && !/[\u0000-\u001f\u007f]/.test(value)
    ? value
    : '/chat';
}

const emailSchema = z.string().trim().toLowerCase().max(254).email();
const passwordSchema = z.string().min(10).max(72);
const nextSchema = z.string().max(2048).optional();
const baseSchema = z.object({ email: emailSchema, next: nextSchema }).strict();
const schemas = {
  login: baseSchema.extend({ password: passwordSchema }),
  register: baseSchema.extend({ password: passwordSchema, consent: z.literal(CURRENT_TERMS_VERSION) }),
  resend: baseSchema.extend({ consent: z.literal(CURRENT_TERMS_VERSION).optional() }),
  recovery: baseSchema,
  password: z.object({ password: passwordSchema, next: nextSchema }).strict(),
} as const;

export async function parseAuthInput(kind: AuthInputKind, request: Request): Promise<AuthInput> {
  try {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new AuthInputError();
    const declaredLength = Number(request.headers.get('content-length') ?? 0);
    if (declaredLength > MAX_AUTH_BODY_BYTES) throw new AuthInputError();
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_AUTH_BODY_BYTES) throw new AuthInputError();
    const value = schemas[kind].parse(JSON.parse(text));
    return { ...value, next: safeNext(value.next) };
  } catch (error) {
    if (error instanceof AuthInputError) throw error;
    throw new AuthInputError();
  }
}

const ERROR_DEFINITIONS: Record<AuthErrorCode, { status: number; message: string }> = {
  INVALID_CREDENTIALS: { status: 401, message: '邮箱或密码不正确，请重试。' },
  EMAIL_NOT_CONFIRMED: { status: 403, message: '邮箱尚未验证，请先查收验证邮件。' },
  RATE_LIMITED: { status: 429, message: '操作过于频繁，请稍后重试。' },
  INVALID_INPUT: { status: 400, message: '请检查邮箱、密码和条款勾选状态。' },
  AUTH_UNAVAILABLE: { status: 503, message: '认证服务暂时不可用，请稍后重试。' },
  RECOVERY_REQUIRED: { status: 401, message: '重设链接无效或已过期，请重新发送密码恢复邮件。' },
};

export function authError(code: AuthErrorCode, retryAfterSeconds?: number): Response {
  const definition = ERROR_DEFINITIONS[code];
  return Response.json(
    { code, message: definition.message },
    {
      status: definition.status,
      ...(code === 'RATE_LIMITED' && retryAfterSeconds
        ? { headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) } }
        : {}),
    },
  );
}
