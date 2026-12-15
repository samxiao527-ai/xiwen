import { createDecipheriv, createSign, createVerify, randomUUID } from 'node:crypto';
import {
  PaymentEventError,
  PaymentProviderRequestError,
  PaymentProviderUnavailableError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type CreateRefundInput,
  type CreateRefundResult,
  type PaymentEvent,
  type PaymentProvider,
} from './provider';

export interface WeChatPayConfig {
  mchid: string;
  appid: string;
  apiV3Key: string;
  certSerialNo: string;
  privateKey: string;
  platformCert: string;
}

const REQUIRED_ENV_VARS = [
  'WECHAT_PAY_MCHID',
  'WECHAT_PAY_APPID',
  'WECHAT_PAY_API_V3_KEY',
  'WECHAT_PAY_CERT_SERIAL_NO',
  'WECHAT_PAY_PRIVATE_KEY',
  'WECHAT_PAY_PLATFORM_CERT',
] as const;

// 商户 API v3 配置全部来自服务端环境变量；缺失任何一项都明确不可用，不降级 Fake。
export function wechatConfigFromEnv(env: Record<string, string | undefined> = process.env): WeChatPayConfig {
  const missing = REQUIRED_ENV_VARS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new PaymentProviderUnavailableError(`微信支付商户配置缺失：${missing.join('、')}`);
  }
  const apiV3Key = env.WECHAT_PAY_API_V3_KEY!.trim();
  if (Buffer.byteLength(apiV3Key, 'utf8') !== 32) {
    throw new PaymentProviderUnavailableError('WECHAT_PAY_API_V3_KEY 必须是 32 字节');
  }
  return {
    mchid: env.WECHAT_PAY_MCHID!.trim(),
    appid: env.WECHAT_PAY_APPID!.trim(),
    apiV3Key,
    certSerialNo: env.WECHAT_PAY_CERT_SERIAL_NO!.trim(),
    privateKey: env.WECHAT_PAY_PRIVATE_KEY!.trim(),
    platformCert: env.WECHAT_PAY_PLATFORM_CERT!.trim(),
  };
}

const API_BASE = 'https://api.mch.weixin.qq.com';
const TIMESTAMP_TOLERANCE_SECONDS = 300;

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

interface WeChatNotification {
  id?: unknown;
  event_type?: unknown;
  resource?: {
    algorithm?: unknown;
    ciphertext?: unknown;
    nonce?: unknown;
    associated_data?: unknown;
  };
}

export class WeChatPayProvider implements PaymentProvider {
  readonly name = 'wechat' as const;

  constructor(private readonly config: WeChatPayConfig) {}

  private sign(message: string): string {
    return createSign('RSA-SHA256').update(message).sign(this.config.privateKey, 'base64');
  }

  private async callApi<T>(path: string, body: unknown): Promise<T> {
    const payload = JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomUUID().replaceAll('-', '');
    const signature = this.sign(`POST\n${path}\n${timestamp}\n${nonce}\n${payload}\n`);
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${this.config.mchid}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.config.certSerialNo}"`,
      },
      body: payload,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new PaymentProviderRequestError(`微信支付 API 返回 ${response.status}：${text.slice(0, 200)}`);
    }
    return JSON.parse(text) as T;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const result = await this.callApi<{ code_url?: unknown }>('/v3/pay/transactions/native', {
      appid: this.config.appid,
      mchid: this.config.mchid,
      description: input.description,
      out_trade_no: input.orderId,
      notify_url: input.notifyUrl,
      amount: { total: input.amountCents, currency: 'CNY' },
    });
    const codeUrl = asNonEmptyString(result.code_url);
    if (!codeUrl) throw new PaymentProviderRequestError('微信支付未返回 code_url');
    return { paymentUrl: codeUrl, providerOrderId: input.orderId };
  }

  async createRefund(input: CreateRefundInput): Promise<CreateRefundResult> {
    const result = await this.callApi<{ refund_id?: unknown }>('/v3/refund/domestic/refunds', {
      out_trade_no: input.orderId,
      out_refund_no: input.refundId,
      reason: input.reason.slice(0, 80),
      amount: { refund: input.amountCents, total: input.totalCents, currency: 'CNY' },
    });
    const refundId = asNonEmptyString(result.refund_id);
    if (!refundId) throw new PaymentProviderRequestError('微信退款未返回 refund_id');
    return { providerRefundId: refundId };
  }

  async verifyAndParseWebhook(request: Request): Promise<PaymentEvent> {
    const timestamp = request.headers.get('Wechatpay-Timestamp') ?? '';
    const nonce = request.headers.get('Wechatpay-Nonce') ?? '';
    const signature = request.headers.get('Wechatpay-Signature') ?? '';
    const body = await request.text();
    if (!timestamp || !nonce || !signature) throw new PaymentEventError('缺少微信支付签名头');
    const seconds = Number(timestamp);
    if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(Date.now() / 1000) - seconds) > TIMESTAMP_TOLERANCE_SECONDS) {
      throw new PaymentEventError('回调时间戳超出容忍范围');
    }
    const valid = createVerify('RSA-SHA256')
      .update(`${timestamp}\n${nonce}\n${body}\n`)
      .verify(this.config.platformCert, signature, 'base64');
    if (!valid) throw new PaymentEventError('微信平台签名无效');

    let notification: WeChatNotification;
    try {
      notification = JSON.parse(body) as WeChatNotification;
    } catch {
      throw new PaymentEventError('回调报文不是合法 JSON');
    }
    const eventId = asNonEmptyString(notification.id);
    const eventType = asNonEmptyString(notification.event_type);
    if (!eventId || !eventType || !notification.resource) throw new PaymentEventError('回调报文字段缺失');
    const plain = this.decryptResource(notification.resource);

    if (eventType === 'TRANSACTION.SUCCESS') {
      const orderId = asNonEmptyString(plain.out_trade_no);
      const amount = plain.amount as Record<string, unknown> | undefined;
      const amountCents = asNonNegativeInteger(amount?.total);
      if (!orderId || amountCents === undefined || amountCents <= 0) throw new PaymentEventError('支付回调字段缺失');
      return {
        provider: 'wechat',
        providerEventId: eventId,
        type: 'payment.succeeded',
        orderId,
        amountCents,
        providerOrderId: asNonEmptyString(plain.transaction_id),
        occurredAt: new Date().toISOString(),
        raw: notification,
      };
    }
    if (eventType === 'REFUND.SUCCESS') {
      const orderId = asNonEmptyString(plain.out_trade_no);
      const amount = plain.amount as Record<string, unknown> | undefined;
      const amountCents = asNonNegativeInteger(amount?.refund);
      if (!orderId || amountCents === undefined) throw new PaymentEventError('退款回调字段缺失');
      return {
        provider: 'wechat',
        providerEventId: eventId,
        type: 'refund.succeeded',
        orderId,
        amountCents,
        refundId: asNonEmptyString(plain.out_refund_no),
        providerRefundId: asNonEmptyString(plain.refund_id),
        occurredAt: new Date().toISOString(),
        raw: notification,
      };
    }
    throw new PaymentEventError(`不支持的事件类型：${eventType}`);
  }

  private decryptResource(resource: NonNullable<WeChatNotification['resource']>): Record<string, unknown> {
    if (resource.algorithm !== 'AEAD_AES_256_GCM') throw new PaymentEventError('不支持的回调资源算法');
    const ciphertext = asNonEmptyString(resource.ciphertext);
    const nonce = asNonEmptyString(resource.nonce);
    if (!ciphertext || !nonce) throw new PaymentEventError('回调资源字段缺失');
    try {
      const data = Buffer.from(ciphertext, 'base64');
      const authTag = data.subarray(data.length - 16);
      const encrypted = data.subarray(0, data.length - 16);
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(this.config.apiV3Key, 'utf8'), Buffer.from(nonce, 'utf8'));
      decipher.setAAD(Buffer.from(asNonEmptyString(resource.associated_data) ?? '', 'utf8'));
      decipher.setAuthTag(authTag);
      const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
      return JSON.parse(plain) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof PaymentEventError) throw error;
      throw new PaymentEventError('回调资源解密失败');
    }
  }
}
