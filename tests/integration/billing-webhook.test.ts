import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { createFakeWebhookRequest } from '@/lib/billing/fake-provider';
import { createOrder, getOrderForUser, transitionOrder } from '@/lib/billing/orders';
import { decideRefund, markRefundSubmitted, requestRefund } from '@/lib/billing/refunds';
import { POST as webhookRoute } from '@/app/api/billing/webhook/route';

const { fulfillPaidOrderMock, revokeRefundedMock } = vi.hoisted(() => ({
  fulfillPaidOrderMock: vi.fn(),
  revokeRefundedMock: vi.fn(),
}));
vi.mock('@/lib/billing/fulfillment', () => ({
  fulfillPaidOrder: fulfillPaidOrderMock,
  revokeRefundedOrderEntitlements: revokeRefundedMock,
}));

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const SECRET = 'webhook-integration-secret';

describe.skipIf(!enabled)('billing webhook 幂等与乱序', () => {
  let admin: SupabaseClient;
  let user: User;
  let savedSecret: string | undefined;

  beforeAll(async () => {
    savedSecret = process.env.BILLING_FAKE_WEBHOOK_SECRET;
    process.env.BILLING_FAKE_WEBHOOK_SECRET = SECRET;
    admin = createClient(url!, serviceKey!);
    const { data, error } = await admin.auth.admin.createUser({
      email: `billing-webhook-${crypto.randomUUID()}@example.test`,
      email_confirm: true,
    });
    if (error) throw error;
    user = data.user;
  });

  afterAll(async () => {
    if (savedSecret === undefined) delete process.env.BILLING_FAKE_WEBHOOK_SECRET;
    else process.env.BILLING_FAKE_WEBHOOK_SECRET = savedSecret;
    await admin.auth.admin.deleteUser(user.id);
  });

  function eventBody(overrides: Record<string, unknown>) {
    return {
      eventId: `evt-${crypto.randomUUID()}`,
      type: 'payment.succeeded',
      orderId: 'placeholder',
      amountCents: 9900,
      ...overrides,
    };
  }

  async function postEvent(body: unknown, secret: string = SECRET): Promise<Response> {
    return webhookRoute(createFakeWebhookRequest(JSON.stringify(body), secret));
  }

  async function eventsFor(orderId: string) {
    const { data, error } = await admin.from('payment_events').select('*').eq('order_id', orderId).order('created_at');
    if (error) throw error;
    return data;
  }

  it('支付成功：pending → paid，记录渠道单号，事件落库', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const response = await postEvent(eventBody({ orderId: order.id, providerOrderId: 'fake-tx-1' }));
    expect(response.status).toBe(200);
    expect((await response.json()).code).toBe('SUCCESS');
    const current = await getOrderForUser(user.id, order.id);
    expect(current?.status).toBe('paid');
    expect(current?.providerOrderId).toBe('fake-tx-1');
    expect(current?.paidAt).not.toBeNull();
    const events = await eventsFor(order.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: 'payment.succeeded', amount_cents: 9900, provider: 'fake' });
  });

  it('支付失败：pending → failed', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const response = await postEvent(eventBody({ type: 'payment.failed', orderId: order.id }));
    expect(response.status).toBe(200);
    expect((await getOrderForUser(user.id, order.id))?.status).toBe('failed');
  });

  it('重复成功事件：只落库一次、不重复流转、不多发权益', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const body = eventBody({ orderId: order.id, providerOrderId: 'fake-tx-dup' });
    const first = await postEvent(body);
    expect(first.status).toBe(200);
    const paidOnce = await getOrderForUser(user.id, order.id);

    const second = await postEvent(body);
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.code).toBe('SUCCESS');
    expect(secondBody.duplicate).toBe(true);

    expect(await eventsFor(order.id)).toHaveLength(1);
    const current = await getOrderForUser(user.id, order.id);
    expect(current?.status).toBe('paid');
    expect(current?.paidAt).toBe(paidOnce?.paidAt);
    expect(current?.updatedAt).toBe(paidOnce?.updatedAt);
  });

  it('乱序失败事件不覆盖已支付订单', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    await postEvent(eventBody({ orderId: order.id }));
    const late = await postEvent(eventBody({ type: 'payment.failed', orderId: order.id }));
    expect(late.status).toBe(200);
    expect((await late.json()).transitioned).toBe(false);
    expect((await getOrderForUser(user.id, order.id))?.status).toBe('paid');
    // 两个事件都留痕，便于对账
    expect(await eventsFor(order.id)).toHaveLength(2);
  });

  it('伪造签名：400，订单不变，事件不落库', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const response = await postEvent(eventBody({ orderId: order.id }), 'wrong-secret');
    expect(response.status).toBe(400);
    expect((await getOrderForUser(user.id, order.id))?.status).toBe('pending');
    expect(await eventsFor(order.id)).toHaveLength(0);
  });

  it('金额不符的支付成功：拒绝且订单保持 pending、事件不落库', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const response = await postEvent(eventBody({ orderId: order.id, amountCents: 100 }));
    expect(response.status).toBe(500);
    expect((await getOrderForUser(user.id, order.id))?.status).toBe('pending');
    expect(await eventsFor(order.id)).toHaveLength(0);
  });

  it('未知订单：404，事件不落库', async () => {
    const response = await postEvent(eventBody({ orderId: crypto.randomUUID() }));
    expect(response.status).toBe(404);
  });

  it('支付成功但页面断网：无客户端回跳，webhook 仍使订单生效', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'bundle_8_reports_90d', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    // 用户付完款直接断网，只有渠道回调到达服务端
    const response = await postEvent(eventBody({ orderId: order.id, amountCents: 69900 }));
    expect(response.status).toBe(200);
    const current = await getOrderForUser(user.id, order.id);
    expect(current?.status).toBe('paid');
    expect(current?.amountCents).toBe(69900);
  });

  it('refund.succeeded 无待处理退款：拒绝且订单保持 paid', async () => {
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    await postEvent(eventBody({ orderId: order.id }));
    const response = await postEvent(eventBody({ type: 'refund.succeeded', orderId: order.id }));
    expect(response.status).toBe(500);
    expect((await getOrderForUser(user.id, order.id))?.status).toBe('paid');
  });

  it('完整性拒绝输出结构化告警日志', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
      await postEvent(eventBody({ orderId: order.id, amountCents: 100 }));
      expect(errorSpy).toHaveBeenCalledWith(
        '[billing] webhook 处理失败',
        expect.objectContaining({ code: 'amount_mismatch', orderId: order.id }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('履约至少一次：重放支付成功且订单仍 paid 时再次驱动履约（履约方幂等）', async () => {
    fulfillPaidOrderMock.mockClear();
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const body = eventBody({ orderId: order.id });
    await postEvent(body);
    await postEvent(body);
    expect(fulfillPaidOrderMock).toHaveBeenCalledTimes(2);
    expect(fulfillPaidOrderMock).toHaveBeenCalledWith(expect.objectContaining({ id: order.id, status: 'paid' }));
  });

  it('订单已退款后重放支付成功不再驱动履约', async () => {
    fulfillPaidOrderMock.mockClear();
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    const body = eventBody({ orderId: order.id });
    await postEvent(body);
    expect(fulfillPaidOrderMock).toHaveBeenCalledTimes(1);
    await transitionOrder(order.id, 'refund_pending');
    await transitionOrder(order.id, 'refunded');
    await postEvent(body);
    expect(fulfillPaidOrderMock).toHaveBeenCalledTimes(1);
  });

  it('退款回收钩子：refund.succeeded 流转后驱动，重放仍驱动（回收方幂等）', async () => {
    revokeRefundedMock.mockClear();
    const { order } = await createOrder({ userId: user.id, sku: 'single_report', provider: 'fake', idempotencyKey: `w-${crypto.randomUUID()}` });
    await postEvent(eventBody({ orderId: order.id }));
    const refund = await requestRefund({ userId: user.id, orderId: order.id, reason: '未生成有效报告' });
    const { data: adminUser, error: adminError } = await admin.auth.admin.createUser({
      email: `billing-hook-admin-${crypto.randomUUID()}@example.test`,
      email_confirm: true,
    });
    if (adminError) throw adminError;
    try {
      await decideRefund({ refundId: refund.id, adminId: adminUser.user.id, approve: true });
      await markRefundSubmitted(refund.id, 'fake-refund-hook');
      const body = eventBody({ type: 'refund.succeeded', orderId: order.id, refundId: refund.id, providerRefundId: 'fake-refund-hook' });
      await postEvent(body);
      await postEvent(body);
      expect(revokeRefundedMock).toHaveBeenCalledTimes(2);
      expect(revokeRefundedMock).toHaveBeenCalledWith(expect.objectContaining({ id: order.id, status: 'refunded' }));
    } finally {
      await admin.auth.admin.deleteUser(adminUser.user.id);
    }
  });
});
