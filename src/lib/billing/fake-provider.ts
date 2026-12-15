import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  PaymentEventError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type CreateRefundResult,
  type PaymentEvent,
  type PaymentProvider,
} from './provider';

const TIMESTAMP_TOLERANCE_SECONDS = 300;

export function signFakePayload(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

// 测试辅助：构造一个带合法签名的 Fake 回调请求。
export function createFakeWebhookRequest(
  body: string,
  secret: string,
  timestamp: string = Math.floor(Date.now() / 1000).toString(),
): Request {
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-fake-timestamp': timestamp,
      'x-fake-signature': signFakePayload(secret, timestamp, body),
    },
    body,
  });
}

// 仅在非生产环境使用的假支付渠道：不产生真实交易，用于打通订单/回调/退款全链路测试。
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;

  constructor(private readonly options: { webhookSecret: string }) {}

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const providerOrderId = `fake-pay-${randomUUID()}`;
    const paymentUrl = `https://fake-pay.invalid/checkout/${providerOrderId}?order=${input.orderId}&amount=${input.amountCents}`;
    return { paymentUrl, providerOrderId };
  }

  async createRefund(): Promise<CreateRefundResult> {
    return { providerRefundId: `fake-refund-${randomUUID()}` };
  }

  async verifyAndParseWebhook(request: Request): Promise<PaymentEvent> {
    const timestamp = request.headers.get('x-fake-timestamp') ?? '';
    const signature = request.headers.get('x-fake-signature') ?? '';
    const body = await request.text();
    if (!timestamp || !signature) throw new PaymentEventError('缺少 Fake 签名头');
    const seconds = Number(timestamp);
    if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(Date.now() / 1000) - seconds) > TIMESTAMP_TOLERANCE_SECONDS) {
      throw new PaymentEventError('回调时间戳超出容忍范围');
    }
    const expected = signFakePayload(this.options.webhookSecret, timestamp, body);
    const actual = Buffer.from(signature, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    if (actual.length !== expectedBuffer.length || !timingSafeEqual(actual, expectedBuffer)) {
      throw new PaymentEventError('Fake 回调签名无效');
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new PaymentEventError('回调报文不是合法 JSON');
    }
    const type = payload.type;
    if (type !== 'payment.succeeded' && type !== 'payment.failed' && type !== 'refund.succeeded') {
      throw new PaymentEventError('不允许的支付事件类型');
    }
    if (typeof payload.eventId !== 'string' || !payload.eventId) throw new PaymentEventError('缺少 eventId');
    if (typeof payload.orderId !== 'string' || !payload.orderId) throw new PaymentEventError('缺少 orderId');
    if (typeof payload.amountCents !== 'number' || !Number.isSafeInteger(payload.amountCents) || payload.amountCents < 0) {
      throw new PaymentEventError('回调金额非法');
    }
    return {
      provider: 'fake',
      providerEventId: payload.eventId,
      type,
      orderId: payload.orderId,
      amountCents: payload.amountCents,
      providerOrderId: typeof payload.providerOrderId === 'string' ? payload.providerOrderId : undefined,
      refundId: typeof payload.refundId === 'string' ? payload.refundId : undefined,
      providerRefundId: typeof payload.providerRefundId === 'string' ? payload.providerRefundId : undefined,
      occurredAt: typeof payload.occurredAt === 'string' ? payload.occurredAt : new Date().toISOString(),
      raw: payload,
    };
  }
}
