import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { UnknownSkuError } from '@/lib/billing/catalog';
import {
  applyPaymentEvent,
  createOrder,
  getOrderForUser,
  InvalidOrderTransitionError,
  listOrdersForUser,
  transitionOrder,
} from '@/lib/billing/orders';
import {
  decideRefund,
  listRefundsForUser,
  markRefundSubmitted,
  requestRefund,
} from '@/lib/billing/refunds';
import { FakePaymentProvider } from '@/lib/billing/fake-provider';

const { authState } = vi.hoisted(() => ({
  authState: { user: null as { id: string; email: string } | null },
}));
vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    getCurrentUser: () => Promise.resolve(authState.user),
    requireUser: () => (authState.user ? Promise.resolve(authState.user) : Promise.reject(new UnauthorizedError())),
  };
});

import { GET as refundsGET, PATCH as refundsPATCH, POST as refundsPOST } from '@/app/api/billing/refunds/route';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);

describe.skipIf(!enabled)('billing 订单与状态机', () => {
  let admin: SupabaseClient;
  const users: User[] = [];
  let alice: User;
  let bob: User;
  const passwords = new Map<string, string>();

  async function createUser(label: string): Promise<User> {
    const email = `billing-${label}-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    users.push(data.user);
    passwords.set(data.user.id, password);
    return data.user;
  }

  async function signIn(user: User): Promise<SupabaseClient> {
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { error } = await client.auth.signInWithPassword({ email: user.email!, password: passwords.get(user.id)! });
    if (error) throw error;
    return client;
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    alice = await createUser('alice');
    bob = await createUser('bob');
  });

  afterAll(async () => {
    for (const user of users) await admin.auth.admin.deleteUser(user.id);
  });

  it('创建订单按服务端 catalog 定价，未知 SKU 拒绝', async () => {
    const { order, replayed } = await createOrder({
      userId: alice.id,
      sku: 'single_report',
      provider: 'fake',
      idempotencyKey: `k-${crypto.randomUUID()}`,
    });
    expect(replayed).toBe(false);
    expect(order).toMatchObject({
      userId: alice.id,
      sku: 'single_report',
      amountCents: 9900,
      currency: 'CNY',
      status: 'pending',
      provider: 'fake',
    });
    expect(order.paidAt).toBeNull();
    await expect(
      createOrder({ userId: alice.id, sku: 'nope', provider: 'fake', idempotencyKey: `k-${crypto.randomUUID()}` }),
    ).rejects.toThrow(UnknownSkuError);
  });

  it('同一 idempotencyKey 重试返回原订单，不产生重复行；换 SKU 冲突', async () => {
    const key = `replay-${crypto.randomUUID()}`;
    const first = await createOrder({ userId: alice.id, sku: 'bundle_8_reports_90d', provider: 'fake', idempotencyKey: key });
    const second = await createOrder({ userId: alice.id, sku: 'bundle_8_reports_90d', provider: 'fake', idempotencyKey: key });
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.amountCents).toBe(69900);
    const { data } = await admin.from('orders').select('id').eq('user_id', alice.id).eq('idempotency_key', key);
    expect(data).toHaveLength(1);
    await expect(
      createOrder({ userId: alice.id, sku: 'single_report', provider: 'fake', idempotencyKey: key }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it('订单只能按 pending → paid → refund_pending → refunded 流转，非法流转拒绝', async () => {
    const { order } = await createOrder({
      userId: alice.id,
      sku: 'single_report',
      provider: 'fake',
      idempotencyKey: `flow-${crypto.randomUUID()}`,
    });
    await expect(transitionOrder(order.id, 'refunded')).rejects.toThrow(InvalidOrderTransitionError);
    await expect(transitionOrder(order.id, 'refund_pending')).rejects.toThrow(InvalidOrderTransitionError);

    const paid = await transitionOrder(order.id, 'paid');
    expect(paid.status).toBe('paid');
    expect(paid.paidAt).not.toBeNull();

    // 乱序失败不得覆盖已支付
    await expect(transitionOrder(order.id, 'failed')).rejects.toThrow(InvalidOrderTransitionError);
    await expect(transitionOrder(order.id, 'cancelled')).rejects.toThrow(InvalidOrderTransitionError);
    // 必须经 refund_pending 才能 refunded
    await expect(transitionOrder(order.id, 'refunded')).rejects.toThrow(InvalidOrderTransitionError);

    expect((await transitionOrder(order.id, 'refund_pending')).status).toBe('refund_pending');
    expect((await transitionOrder(order.id, 'refunded')).status).toBe('refunded');
    await expect(transitionOrder(order.id, 'paid')).rejects.toThrow(InvalidOrderTransitionError);
  });

  it('pending 可取消或标记失败，终态后拒绝任何流转', async () => {
    const cancelled = await createOrder({ userId: alice.id, sku: 'single_report', provider: 'fake', idempotencyKey: `c-${crypto.randomUUID()}` });
    expect((await transitionOrder(cancelled.order.id, 'cancelled')).status).toBe('cancelled');
    await expect(transitionOrder(cancelled.order.id, 'paid')).rejects.toThrow(InvalidOrderTransitionError);

    const failed = await createOrder({ userId: bob.id, sku: 'single_report', provider: 'fake', idempotencyKey: `f-${crypto.randomUUID()}` });
    expect((await transitionOrder(failed.order.id, 'failed')).status).toBe('failed');
    await expect(transitionOrder(failed.order.id, 'paid')).rejects.toThrow(InvalidOrderTransitionError);
  });

  it('getOrderForUser / listOrdersForUser 只返回本人订单', async () => {
    const { order } = await createOrder({ userId: alice.id, sku: 'single_report', provider: 'fake', idempotencyKey: `q-${crypto.randomUUID()}` });
    expect((await getOrderForUser(alice.id, order.id))?.id).toBe(order.id);
    expect(await getOrderForUser(bob.id, order.id)).toBeNull();
    const aliceOrders = await listOrdersForUser(alice.id);
    expect(aliceOrders.some((row) => row.id === order.id)).toBe(true);
    expect(aliceOrders.every((row) => row.userId === alice.id)).toBe(true);
  });

  it('RLS：本人可读自己的订单，他人与匿名不可读，客户端不可写状态', async () => {
    const { order } = await createOrder({ userId: alice.id, sku: 'single_report', provider: 'fake', idempotencyKey: `rls-${crypto.randomUUID()}` });
    const aliceClient = await signIn(alice);
    const bobClient = await signIn(bob);
    const anonClient = createClient(url!, anonKey!, { auth: { persistSession: false } });

    const own = await aliceClient.from('orders').select('*').eq('id', order.id);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);

    const other = await bobClient.from('orders').select('*').eq('id', order.id);
    expect(other.data).toEqual([]);
    // 匿名角色没有任何表权限
    const anonymous = await anonClient.from('orders').select('*').eq('id', order.id);
    expect(anonymous.error).not.toBeNull();

    const insert = await aliceClient.from('orders').insert({
      user_id: alice.id, sku: 'single_report', amount_cents: 1, provider: 'fake', idempotency_key: `hack-${crypto.randomUUID()}`,
    });
    expect(insert.error).not.toBeNull();
    const update = await aliceClient.from('orders').update({ status: 'paid' }).eq('id', order.id);
    expect(update.error).not.toBeNull();
    const remove = await aliceClient.from('orders').delete().eq('id', order.id);
    expect(remove.error).not.toBeNull();

    // 支付事件表不对客户端开放
    const events = await aliceClient.from('payment_events').select('*');
    expect(events.error).not.toBeNull();

    // 状态未被客户端篡改
    const current = await getOrderForUser(alice.id, order.id);
    expect(current?.status).toBe('pending');
  });
});

describe.skipIf(!enabled)('billing 退款', () => {
  let admin: SupabaseClient;
  let alice: User;
  let bob: User;
  let adminUser: User;
  const passwords = new Map<string, string>();
  let savedAdminEmails: string | undefined;

  async function createUser(label: string): Promise<User> {
    const email = `billing-refund-${label}-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    passwords.set(data.user.id, password);
    return data.user;
  }

  async function signIn(user: User): Promise<SupabaseClient> {
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { error } = await client.auth.signInWithPassword({ email: user.email!, password: passwords.get(user.id)! });
    if (error) throw error;
    return client;
  }

  async function paidOrder(userId: string, sku = 'single_report') {
    const { order } = await createOrder({ userId, sku, provider: 'fake', idempotencyKey: `r-${crypto.randomUUID()}` });
    await transitionOrder(order.id, 'paid');
    return order;
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    alice = await createUser('alice');
    bob = await createUser('bob');
    adminUser = await createUser('admin');
    savedAdminEmails = process.env.BILLING_ADMIN_EMAILS;
    process.env.BILLING_ADMIN_EMAILS = adminUser.email!;
  });

  afterAll(async () => {
    if (savedAdminEmails === undefined) delete process.env.BILLING_ADMIN_EMAILS;
    else process.env.BILLING_ADMIN_EMAILS = savedAdminEmails;
    for (const user of [alice, bob, adminUser]) await admin.auth.admin.deleteUser(user.id);
  });

  it('单篇未出报告：请求 → 批准 → 渠道退款 → refund.succeeded 闭环', async () => {
    const order = await paidOrder(alice.id);
    const refund = await requestRefund({ userId: alice.id, orderId: order.id, reason: '未生成有效报告' });
    expect(refund).toMatchObject({ status: 'requested', amountCents: 9900, orderId: order.id, userId: alice.id });

    // 同一订单已有进行中的退款，重复请求拒绝
    await expect(requestRefund({ userId: alice.id, orderId: order.id, reason: '再次申请' })).rejects.toMatchObject({
      code: 'refund_already_active',
    });

    const approved = await decideRefund({ refundId: refund.id, adminId: adminUser.id, approve: true });
    expect(approved.status).toBe('processing');
    expect(approved.decidedBy).toBe(adminUser.id);
    expect((await getOrderForUser(alice.id, order.id))?.status).toBe('refund_pending');

    const provider = new FakePaymentProvider({ webhookSecret: 'x' });
    const submission = await provider.createRefund({
      orderId: order.id,
      providerOrderId: null,
      refundId: refund.id,
      amountCents: 9900,
      totalCents: 9900,
      reason: '未生成有效报告',
    });
    const submitted = await markRefundSubmitted(refund.id, submission.providerRefundId);
    expect(submitted.providerRefundId).toBe(submission.providerRefundId);

    const applied = await applyPaymentEvent({
      provider: 'fake',
      providerEventId: `evt-${crypto.randomUUID()}`,
      type: 'refund.succeeded',
      orderId: order.id,
      amountCents: 9900,
      refundId: refund.id,
      providerRefundId: submission.providerRefundId,
      payload: {},
    });
    expect(applied.transitioned).toBe(true);
    expect(applied.order.status).toBe('refunded');
    const refunds = await listRefundsForUser(alice.id);
    expect(refunds.find((row) => row.id === refund.id)?.status).toBe('succeeded');
  });

  it('套餐按公式退款：3 篇成功报告可退 40200 分', async () => {
    const order = await paidOrder(alice.id, 'bundle_8_reports_90d');
    const refund = await requestRefund({ userId: alice.id, orderId: order.id, reason: '改用单篇', succeededReportCount: 3 });
    expect(refund.amountCents).toBe(40200);
  });

  it('已出有效报告的单篇不可退', async () => {
    const order = await paidOrder(alice.id);
    await expect(
      requestRefund({ userId: alice.id, orderId: order.id, reason: '不想要了', succeededReportCount: 1 }),
    ).rejects.toMatchObject({ code: 'not_refundable' });
  });

  it('未支付订单与他人订单不可退', async () => {
    const { order: pending } = await createOrder({ userId: alice.id, sku: 'single_report', provider: 'fake', idempotencyKey: `r-${crypto.randomUUID()}` });
    await expect(requestRefund({ userId: alice.id, orderId: pending.id, reason: '未支付' })).rejects.toMatchObject({
      code: 'not_refundable',
    });
    const paid = await paidOrder(alice.id);
    await expect(requestRefund({ userId: bob.id, orderId: paid.id, reason: '他人订单' })).rejects.toMatchObject({
      code: 'order_not_found',
    });
  });

  it('管理员拒绝退款：订单保持 paid，可再次申请', async () => {
    const order = await paidOrder(alice.id);
    const refund = await requestRefund({ userId: alice.id, orderId: order.id, reason: '申请退款' });
    const rejected = await decideRefund({ refundId: refund.id, adminId: adminUser.id, approve: false });
    expect(rejected.status).toBe('rejected');
    expect((await getOrderForUser(alice.id, order.id))?.status).toBe('paid');
    const again = await requestRefund({ userId: alice.id, orderId: order.id, reason: '补充材料后再次申请' });
    expect(again.status).toBe('requested');
  });

  it('退款金额不符的 refund.succeeded 拒绝（不多退）', async () => {
    const order = await paidOrder(alice.id);
    const refund = await requestRefund({ userId: alice.id, orderId: order.id, reason: '未生成有效报告' });
    await decideRefund({ refundId: refund.id, adminId: adminUser.id, approve: true });
    await expect(
      applyPaymentEvent({
        provider: 'fake',
        providerEventId: `evt-${crypto.randomUUID()}`,
        type: 'refund.succeeded',
        orderId: order.id,
        amountCents: 9901,
        refundId: refund.id,
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'amount_mismatch' });
    expect((await getOrderForUser(alice.id, order.id))?.status).toBe('refund_pending');
    expect((await listRefundsForUser(alice.id)).find((row) => row.id === refund.id)?.status).toBe('processing');
  });

  it('RLS：本人可读自己的退款，他人不可读，客户端不可写', async () => {
    const order = await paidOrder(alice.id);
    const refund = await requestRefund({ userId: alice.id, orderId: order.id, reason: '未生成有效报告' });
    const aliceClient = await signIn(alice);
    const bobClient = await signIn(bob);

    const own = await aliceClient.from('refunds').select('*').eq('id', refund.id);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);
    expect(await bobClient.from('refunds').select('*').eq('id', refund.id)).toMatchObject({ data: [] });

    const insert = await aliceClient.from('refunds').insert({
      order_id: order.id, user_id: alice.id, amount_cents: 1, reason: '篡改', requested_by: alice.id,
    });
    expect(insert.error).not.toBeNull();
    const update = await aliceClient.from('refunds').update({ status: 'succeeded' }).eq('id', refund.id);
    expect(update.error).not.toBeNull();
    const remove = await aliceClient.from('refunds').delete().eq('id', refund.id);
    expect(remove.error).not.toBeNull();
  });

  it('退款路由：未登录 401；用户请求 201；非管理员审批 403；管理员批准并提交渠道', async () => {
    const order = await paidOrder(alice.id);

    authState.user = null;
    expect((await refundsPOST(new Request('http://localhost/api/billing/refunds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: order.id, reason: '未生成有效报告' }),
    }))).status).toBe(401);

    authState.user = { id: alice.id, email: alice.email! };
    const created = await refundsPOST(new Request('http://localhost/api/billing/refunds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: order.id, reason: '未生成有效报告' }),
    }));
    expect(created.status).toBe(201);
    const { refund } = await created.json();
    expect(refund).toMatchObject({ status: 'requested', amountCents: 9900 });

    const list = await refundsGET();
    expect(list.status).toBe(200);
    expect((await list.json()).refunds.some((row: { id: string }) => row.id === refund.id)).toBe(true);

    authState.user = { id: bob.id, email: bob.email! };
    const forbidden = await refundsPATCH(new Request('http://localhost/api/billing/refunds', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refundId: refund.id, approve: true }),
    }));
    expect(forbidden.status).toBe(403);

    authState.user = { id: adminUser.id, email: adminUser.email! };
    const approved = await refundsPATCH(new Request('http://localhost/api/billing/refunds', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refundId: refund.id, approve: true }),
    }));
    expect(approved.status).toBe(200);
    const approvedBody = await approved.json();
    expect(approvedBody.refund.status).toBe('processing');
    expect(approvedBody.refund.providerRefundId).toMatch(/^fake-refund-/);
    expect((await getOrderForUser(alice.id, order.id))?.status).toBe('refund_pending');
    authState.user = null;
  });
});
