import { createHmac } from 'node:crypto';
import { expect, request as playwrightRequest, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login } from './helpers';

// Fake 渠道的回调密钥：开发/测试默认值与 src/lib/billing/provider.ts 的兜底一致。
const SECRET = process.env.BILLING_FAKE_WEBHOOK_SECRET ?? 'dev-fake-secret';

function sign(body: string): { timestamp: string; signature: string } {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');
  return { timestamp, signature };
}

function webhookHeaders(body: string): Record<string, string> {
  const { timestamp, signature } = sign(body);
  return { 'content-type': 'application/json', 'x-fake-timestamp': timestamp, 'x-fake-signature': signature };
}

test('billing 全流程：下单 → 支付回调幂等 → 订单 → 退款闭环', async ({ page }) => {
  const student = await createStudent();
  const admin = adminClient();
  let adminUserId = '';
  try {
    await login(page, student.email, student.password);

    // 未登录不能下单
    const anonymous = await playwrightRequest.newContext({ baseURL: 'http://localhost:3000' });
    const unauthenticated = await anonymous.post('/api/billing/checkout', {
      data: { sku: 'single_report', idempotencyKey: crypto.randomUUID() },
    });
    expect(unauthenticated.status()).toBe(401);
    await anonymous.dispose();

    // 客户端传 1 元（amount=100）仍按服务端 catalog 收 9900 分
    const checkout = await page.request.post('/api/billing/checkout', {
      data: { sku: 'single_report', idempotencyKey: crypto.randomUUID(), amount: 100 },
    });
    expect(checkout.status()).toBe(200);
    const { order, paymentUrl } = await checkout.json();
    expect(order).toMatchObject({ amountCents: 9900, status: 'pending', sku: 'single_report' });
    expect(paymentUrl).toContain('fake-pay');

    // 支付成功回调（用户付完款断网，只有 webhook 到达服务端）
    const succeedBody = JSON.stringify({
      eventId: `evt-${crypto.randomUUID()}`,
      type: 'payment.succeeded',
      orderId: order.id,
      amountCents: 9900,
      providerOrderId: 'fake-tx-e2e',
    });
    const webhook = await page.request.post('/api/billing/webhook', { headers: webhookHeaders(succeedBody), data: succeedBody });
    expect(webhook.status()).toBe(200);

    // 重复回调：幂等返回，不多发权益
    const duplicate = await page.request.post('/api/billing/webhook', { headers: webhookHeaders(succeedBody), data: succeedBody });
    expect(duplicate.status()).toBe(200);
    expect((await duplicate.json()).duplicate).toBe(true);

    // 伪造签名被拒绝
    const forged = await page.request.post('/api/billing/webhook', {
      headers: { 'content-type': 'application/json', 'x-fake-timestamp': sign(succeedBody).timestamp, 'x-fake-signature': 'forged' },
      data: succeedBody,
    });
    expect(forged.status()).toBe(400);

    // 订单列表：已支付
    const ordersResponse = await page.request.get('/api/billing/orders');
    const paid = (await ordersResponse.json()).orders.find((row: { id: string }) => row.id === order.id);
    expect(paid.status).toBe('paid');

    // 用户提交退款请求
    const refundResponse = await page.request.post('/api/billing/refunds', {
      data: { orderId: order.id, reason: '未生成有效报告' },
    });
    expect(refundResponse.status()).toBe(201);
    const { refund } = await refundResponse.json();
    expect(refund).toMatchObject({ amountCents: 9900, status: 'requested' });

    // 非管理员不能审批
    const forbidden = await page.request.patch('/api/billing/refunds', { data: { refundId: refund.id, approve: true } });
    expect(forbidden.status()).toBe(403);

    // 授权管理员审批（e2e 环境无白名单，用服务角色 RPC 模拟管理员决策）并登记渠道退款单
    const { data: adminUser, error: adminError } = await admin.auth.admin.createUser({
      email: `e2e-billing-admin-${crypto.randomUUID()}@example.test`,
      email_confirm: true,
    });
    if (adminError) throw adminError;
    adminUserId = adminUser.user.id;
    const { error: decideError } = await admin.rpc('decide_refund', { p_refund_id: refund.id, p_admin_id: adminUserId, p_approve: true });
    expect(decideError).toBeNull();
    const { error: submitError } = await admin.rpc('mark_refund_submitted', { p_refund_id: refund.id, p_provider_refund_id: 'fake-refund-e2e' });
    expect(submitError).toBeNull();

    // 渠道退款成功回调
    const refundBody = JSON.stringify({
      eventId: `evt-${crypto.randomUUID()}`,
      type: 'refund.succeeded',
      orderId: order.id,
      amountCents: 9900,
      refundId: refund.id,
      providerRefundId: 'fake-refund-e2e',
    });
    const refundWebhook = await page.request.post('/api/billing/webhook', { headers: webhookHeaders(refundBody), data: refundBody });
    expect(refundWebhook.status()).toBe(200);

    // 终态：订单 refunded，退款 succeeded
    const finalOrders = await page.request.get('/api/billing/orders');
    expect((await finalOrders.json()).orders.find((row: { id: string }) => row.id === order.id).status).toBe('refunded');
    const refunds = await page.request.get('/api/billing/refunds');
    expect((await refunds.json()).refunds.find((row: { id: string }) => row.id === refund.id).status).toBe('succeeded');
  } finally {
    if (adminUserId) await admin.auth.admin.deleteUser(adminUserId);
    await deleteStudent(student.id);
  }
});
