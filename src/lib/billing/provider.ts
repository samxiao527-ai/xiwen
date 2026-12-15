import 'server-only';
import type { BillingProviderName } from './orders';
import { FakePaymentProvider } from './fake-provider';
import { WeChatPayProvider, wechatConfigFromEnv } from './wechat-provider';

// 支付事件只允许这三种类型；其他类型在验签解析阶段直接拒绝。
export type PaymentEventType = 'payment.succeeded' | 'payment.failed' | 'refund.succeeded';

export interface PaymentEvent {
  provider: BillingProviderName;
  providerEventId: string;
  type: PaymentEventType;
  orderId: string;
  amountCents: number;
  providerOrderId?: string;
  refundId?: string;
  providerRefundId?: string;
  occurredAt: string;
  raw: unknown;
}

export interface CreatePaymentInput {
  orderId: string;
  amountCents: number;
  description: string;
  notifyUrl: string;
}

export interface CreatePaymentResult {
  paymentUrl: string;
  providerOrderId: string;
}

export interface CreateRefundInput {
  orderId: string;
  providerOrderId: string | null;
  refundId: string;
  amountCents: number;
  totalCents: number;
  reason: string;
}

export interface CreateRefundResult {
  providerRefundId: string;
}

export interface PaymentProvider {
  readonly name: BillingProviderName;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  createRefund(input: CreateRefundInput): Promise<CreateRefundResult>;
  verifyAndParseWebhook(request: Request): Promise<PaymentEvent>;
}

export class PaymentEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentEventError';
  }
}

export class PaymentProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentProviderUnavailableError';
  }
}

export class PaymentProviderRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentProviderRequestError';
  }
}

// 渠道选择：默认（非生产）Fake；生产必须显式配置微信商户，否则明确不可用，绝不静默降级 Fake。
export function getPaymentProvider(): PaymentProvider {
  const selected = process.env.BILLING_PROVIDER?.trim() || (process.env.NODE_ENV === 'production' ? '' : 'fake');
  if (selected === 'fake') {
    if (process.env.NODE_ENV === 'production') {
      throw new PaymentProviderUnavailableError('生产环境未配置微信支付商户，支付不可用');
    }
    return new FakePaymentProvider({
      webhookSecret: process.env.BILLING_FAKE_WEBHOOK_SECRET?.trim() || 'dev-fake-secret',
    });
  }
  if (selected === 'wechat') return new WeChatPayProvider(wechatConfigFromEnv());
  throw new PaymentProviderUnavailableError(`支付渠道未配置或不受支持：${selected || '(空)'}`);
}
