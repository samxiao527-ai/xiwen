import { describe, expect, it } from 'vitest';
import { reconcileBilling, type ReconcileInput } from '@/lib/billing/reconcile';

function input(overrides: Partial<ReconcileInput> = {}): ReconcileInput {
  return { orders: [], paymentEvents: [], refunds: [], ...overrides };
}

const paidOrder = {
  id: 'order-1',
  userId: 'user-1',
  sku: 'single_report',
  amountCents: 9900,
  status: 'paid',
  createdAt: '2026-12-06T10:00:00+08:00',
};

const succeededEvent = {
  id: 'event-1',
  provider: 'fake',
  providerEventId: 'evt-1',
  eventType: 'payment.succeeded',
  orderId: 'order-1',
  amountCents: 9900,
  createdAt: '2026-12-06T10:01:00+08:00',
};

describe('billing 对账', () => {
  it('账实一致时无差异', () => {
    const result = reconcileBilling(input({ orders: [paidOrder], paymentEvents: [succeededEvent] }));
    expect(result.consistent).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.totals).toMatchObject({ paidOrders: 1, paidAmountCents: 9900, succeededPayments: 1 });
  });

  it('已支付订单缺少成功支付事件 → 差异', () => {
    const result = reconcileBilling(input({ orders: [paidOrder] }));
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('order-1') && issue.includes('缺少'))).toBe(true);
  });

  it('成功支付事件对应订单未处于已支付口径 → 差异（钱已收、单未付）', () => {
    const failedOrder = { ...paidOrder, status: 'failed' };
    const result = reconcileBilling(input({ orders: [failedOrder], paymentEvents: [succeededEvent] }));
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('order-1') && issue.includes('payment.succeeded'))).toBe(true);
  });

  it('支付事件金额与订单不一致 → 差异', () => {
    const result = reconcileBilling(
      input({ orders: [paidOrder], paymentEvents: [{ ...succeededEvent, amountCents: 100 }] }),
    );
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('金额'))).toBe(true);
  });

  it('同一订单重复成功支付事件 → 差异', () => {
    const result = reconcileBilling(
      input({
        orders: [paidOrder],
        paymentEvents: [succeededEvent, { ...succeededEvent, id: 'event-2', providerEventId: 'evt-2' }],
      }),
    );
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('重复'))).toBe(true);
  });

  it('支付事件指向不存在的订单 → 差异', () => {
    const result = reconcileBilling(input({ paymentEvents: [{ ...succeededEvent, orderId: 'ghost' }] }));
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('ghost'))).toBe(true);
  });

  it('订单删除后保留的无主事件只统计不判差异', () => {
    const result = reconcileBilling(
      input({
        orders: [paidOrder],
        paymentEvents: [succeededEvent, { ...succeededEvent, id: 'event-2', providerEventId: 'evt-2', orderId: null }],
      }),
    );
    expect(result.consistent).toBe(true);
    expect(result.totals.orphanedEvents).toBe(1);
  });

  it('已退款订单必须有等额的成功退款记录与退款事件', () => {
    const refunded = { ...paidOrder, id: 'order-2', status: 'refunded' };
    const refundRow = {
      id: 'refund-1',
      orderId: 'order-2',
      amountCents: 9900,
      status: 'succeeded',
      createdAt: '2026-12-06T11:00:00+08:00',
    };
    const refundEvent = {
      ...succeededEvent,
      id: 'event-2',
      providerEventId: 'evt-2',
      eventType: 'refund.succeeded',
      orderId: 'order-2',
    };
    const ok = reconcileBilling(
      input({
        orders: [paidOrder, refunded],
        paymentEvents: [succeededEvent, { ...succeededEvent, id: 'e0', providerEventId: 'e0', orderId: 'order-2' }, refundEvent],
        refunds: [refundRow],
      }),
    );
    expect(ok.consistent).toBe(true);

    const missing = reconcileBilling(
      input({
        orders: [paidOrder, refunded],
        paymentEvents: [succeededEvent, { ...succeededEvent, id: 'e0', providerEventId: 'e0', orderId: 'order-2' }],
        refunds: [refundRow],
      }),
    );
    expect(missing.consistent).toBe(false);
    expect(missing.issues.some((issue) => issue.includes('order-2') && issue.includes('refund.succeeded'))).toBe(true);
  });

  it('退款金额超过原订单金额 → 差异', () => {
    const refunded = { ...paidOrder, id: 'order-2', status: 'refunded' };
    const result = reconcileBilling(
      input({
        orders: [paidOrder, refunded],
        paymentEvents: [
          succeededEvent,
          { ...succeededEvent, id: 'e0', providerEventId: 'e0', orderId: 'order-2' },
          { ...succeededEvent, id: 'e2', providerEventId: 'e2', eventType: 'refund.succeeded', orderId: 'order-2', amountCents: 19900 },
        ],
        refunds: [{ id: 'refund-1', orderId: 'order-2', amountCents: 19900, status: 'succeeded', createdAt: '2026-12-06T11:00:00+08:00' }],
      }),
    );
    expect(result.consistent).toBe(false);
    expect(result.issues.some((issue) => issue.includes('超过'))).toBe(true);
  });

  it('按日汇总：金额按 Asia/Shanghai 日期分组', () => {
    const result = reconcileBilling(
      input({
        orders: [
          paidOrder,
          { ...paidOrder, id: 'order-2', createdAt: '2026-12-07T09:00:00+08:00' },
        ],
        paymentEvents: [
          succeededEvent,
          { ...succeededEvent, id: 'e2', providerEventId: 'e2', orderId: 'order-2', createdAt: '2026-12-07T09:01:00+08:00' },
        ],
      }),
    );
    expect(result.consistent).toBe(true);
    expect(result.daily).toEqual([
      { date: '2026-12-06', paidOrders: 1, paidAmountCents: 9900, refundedOrders: 0, refundedAmountCents: 0 },
      { date: '2026-12-07', paidOrders: 1, paidAmountCents: 9900, refundedOrders: 0, refundedAmountCents: 0 },
    ]);
  });
});
