import { z } from 'zod';
import { CURRENT_TERMS_VERSION, CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';

export const EMAIL_ACCEPTED_MESSAGE = '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。';
export const MAX_AUTH_BODY_BYTES = 16 * 1024;

export type AuthInputKind = 'register' | 'login' | 'resend' | 'recovery' | 'password';
export type AuthErrorCode = 'INVALID_CREDENTIALS' | 'EMAIL_NOT_CONFIRMED' | 'CONSENT_REQUIRED' | 'RATE_LIMITED' | 'INVALID_INPUT' | 'AUTH_UNAVAILABLE' | 'RECOVERY_REQUIRED';

export interface AuthInput {
  email?: string;
  password?: string;
  consent?: string;
  trainingConsent?: string;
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
const registrationPasswordSchema = z.string().min(10).max(72);
const loginPasswordSchema = z.string().min(8).max(72);
const nextSchema = z.string().max(2048).optional();
const baseSchema = z.object({ email: emailSchema, next: nextSchema }).strict();
const trainingConsentSchema = z.literal(CURRENT_TRAINING_TERMS_VERSION);
const schemas = {
  // 登录：已同意当前版本数据训练条款的老用户可不带 trainingConsent；未同意的用户必须携带，由登录路由校验。
  login: baseSchema.extend({ password: loginPasswordSchema, trainingConsent: trainingConsentSchema.optional() }),
  // 注册：一次勾选同时覆盖服务条款、隐私政策与数据训练条款，两份同意版本都必须携带。
  register: baseSchema.extend({ password: registrationPasswordSchema, consent: z.literal(CURRENT_TERMS_VERSION), trainingConsent: trainingConsentSchema }),
  resend: baseSchema.extend({ consent: z.literal(CURRENT_TERMS_VERSION).optional(), trainingConsent: trainingConsentSchema.optional() }),
  recovery: baseSchema,
  // 重设密码会沿用 recovery 会话直接进入产品，同样要求未同意数据训练条款的用户先勾选。
  password: z.object({ password: registrationPasswordSchema, next: nextSchema, trainingConsent: trainingConsentSchema.optional() }).strict(),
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
  CONSENT_REQUIRED: { status: 403, message: '请先阅读并勾选同意《数据训练条款》，再登录。' },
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
