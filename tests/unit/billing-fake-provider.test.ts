import { describe, expect, it } from 'vitest';
import {
  createFakeWebhookRequest,
  FakePaymentProvider,
  signFakePayload,
} from '@/lib/billing/fake-provider';
import { PaymentEventError } from '@/lib/billing/provider';

const SECRET = 'test-fake-secret';

function provider() {
  return new FakePaymentProvider({ webhookSecret: SECRET });
}

describe('FakePaymentProvider', () => {
  it('创建支付返回支付地址与支付单号', async () => {
    const result = await provider().createPayment({
      orderId: 'order-1',
      amountCents: 9900,
      description: '单篇详细报告',
      notifyUrl: 'http://localhost:3000/api/billing/webhook',
    });
    expect(result.providerOrderId).toMatch(/^fake-pay-/);
    expect(result.paymentUrl).toContain(result.providerOrderId);
  });

  it('创建退款返回退款单号', async () => {
    const result = await provider().createRefund({
      orderId: 'order-1',
      providerOrderId: 'fake-pay-x',
      refundId: 'refund-1',
      amountCents: 9900,
      totalCents: 9900,
      reason: '未生成有效报告',
    });
    expect(result.providerRefundId).toMatch(/^fake-refund-/);
  });

  it('验签通过并解析支付成功事件', async () => {
    const body = JSON.stringify({
      eventId: 'evt-1',
      type: 'payment.succeeded',
      orderId: 'order-1',
      amountCents: 9900,
      providerOrderId: 'fake-pay-1',
    });
    const request = createFakeWebhookRequest(body, SECRET);
    const event = await provider().verifyAndParseWebhook(request);
    expect(event).toMatchObject({
      provider: 'fake',
      providerEventId: 'evt-1',
      type: 'payment.succeeded',
      orderId: 'order-1',
      amountCents: 9900,
    });
  });

  it('伪造签名拒绝', async () => {
    const body = JSON.stringify({ eventId: 'evt-2', type: 'payment.succeeded', orderId: 'o', amountCents: 1 });
    const request = createFakeWebhookRequest(body, 'wrong-secret');
    await expect(provider().verifyAndParseWebhook(request)).rejects.toThrow(PaymentEventError);
  });

  it('篡改报文后签名不匹配拒绝', async () => {
    const body = JSON.stringify({ eventId: 'evt-3', type: 'payment.succeeded', orderId: 'o', amountCents: 9900 });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = signFakePayload(SECRET, timestamp, body);
    const tampered = body.replace('9900', '100');
    const request = new Request('http://localhost/api/billing/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-fake-timestamp': timestamp,
        'x-fake-signature': signature,
      },
      body: tampered,
    });
    await expect(provider().verifyAndParseWebhook(request)).rejects.toThrow(PaymentEventError);
  });

  it('过期时间戳拒绝（防重放）', async () => {
    const body = JSON.stringify({ eventId: 'evt-4', type: 'payment.succeeded', orderId: 'o', amountCents: 9900 });
    const stale = (Math.floor(Date.now() / 1000) - 3600).toString();
    const request = new Request('http://localhost/api/billing/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-fake-timestamp': stale,
        'x-fake-signature': signFakePayload(SECRET, stale, body),
      },
      body,
    });
    await expect(provider().verifyAndParseWebhook(request)).rejects.toThrow(PaymentEventError);
  });

  it('不允许的事件类型拒绝', async () => {
    const body = JSON.stringify({ eventId: 'evt-5', type: 'payment.refunded', orderId: 'o', amountCents: 1 });
    const request = createFakeWebhookRequest(body, SECRET);
    await expect(provider().verifyAndParseWebhook(request)).rejects.toThrow(PaymentEventError);
  });

  it('退款成功事件解析出退款单号', async () => {
    const body = JSON.stringify({
      eventId: 'evt-6',
      type: 'refund.succeeded',
      orderId: 'order-1',
      amountCents: 9900,
      providerRefundId: 'fake-refund-1',
    });
    const event = await provider().verifyAndParseWebhook(createFakeWebhookRequest(body, SECRET));
    expect(event).toMatchObject({ type: 'refund.succeeded', providerRefundId: 'fake-refund-1' });
  });
});
