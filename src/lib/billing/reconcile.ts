// 按日核对订单、支付事件与退款：任何金额或状态不一致都列出差异（纯函数，脚本负责 IO 与退出码）。
export interface ReconcileOrder {
  id: string;
  userId: string;
  sku: string;
  amountCents: number;
  status: string;
  createdAt: string;
}

export interface ReconcilePaymentEvent {
  id: string;
  provider: string;
  providerEventId: string;
  eventType: string;
  orderId: string | null;
  amountCents: number | null;
  createdAt: string;
}

export interface ReconcileRefund {
  id: string;
  orderId: string;
  amountCents: number;
  status: string;
  createdAt: string;
}

export interface ReconcileInput {
  orders: ReconcileOrder[];
  paymentEvents: ReconcilePaymentEvent[];
  refunds: ReconcileRefund[];
}

export interface ReconcileDayTotal {
  date: string;
  paidOrders: number;
  paidAmountCents: number;
  refundedOrders: number;
  refundedAmountCents: number;
}

export interface ReconcileResult {
  consistent: boolean;
  issues: string[];
  totals: {
    paidOrders: number;
    paidAmountCents: number;
    succeededPayments: number;
    refundedOrders: number;
    refundedAmountCents: number;
    succeededRefunds: number;
    orphanedEvents: number;
  };
  daily: ReconcileDayTotal[];
}

const PAID_STATUSES = new Set(['paid', 'refund_pending', 'refunded']);

function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
}

export function reconcileBilling(input: ReconcileInput): ReconcileResult {
  const issues: string[] = [];
  const ordersById = new Map(input.orders.map((order) => [order.id, order]));
  const paymentsByOrder = new Map<string, ReconcilePaymentEvent[]>();
  const refundEventsByOrder = new Map<string, ReconcilePaymentEvent[]>();
  let orphanedEvents = 0;

  for (const event of input.paymentEvents) {
    // order_id 为空的事件是订单随账号删除后保留的财务历史（FK on delete set null），只统计不判差异。
    if (!event.orderId) {
      orphanedEvents += 1;
      continue;
    }
    if (!ordersById.has(event.orderId)) {
      issues.push(`支付事件 ${event.providerEventId} 指向不存在的订单 ${event.orderId}`);
      continue;
    }
    const target = event.eventType === 'payment.succeeded'
      ? paymentsByOrder
      : event.eventType === 'refund.succeeded'
        ? refundEventsByOrder
        : null;
    if (target) {
      const list = target.get(event.orderId) ?? [];
      list.push(event);
      target.set(event.orderId, list);
    }
  }

  for (const order of input.orders) {
    if (PAID_STATUSES.has(order.status)) {
      const events = paymentsByOrder.get(order.id) ?? [];
      if (events.length === 0) issues.push(`订单 ${order.id} 已支付但缺少 payment.succeeded 事件`);
      if (events.length > 1) issues.push(`订单 ${order.id} 存在 ${events.length} 条重复 payment.succeeded 事件`);
      for (const event of events) {
        if (event.amountCents !== order.amountCents) {
          issues.push(`订单 ${order.id} 支付金额不一致：订单 ${order.amountCents} 分，事件 ${event.amountCents} 分`);
        }
      }
    } else {
      // 反向核对：钱已收但订单未处于已支付口径（如失败单被重新支付），必须人工介入
      const events = paymentsByOrder.get(order.id) ?? [];
      if (events.length > 0) {
        issues.push(`订单 ${order.id} 状态为 ${order.status} 但存在 payment.succeeded 事件（钱已收、单未付）`);
      }
    }
    if (order.status === 'refunded') {
      const refundRows = input.refunds.filter((row) => row.orderId === order.id && row.status === 'succeeded');
      const refundEvents = refundEventsByOrder.get(order.id) ?? [];
      if (refundRows.length === 0) issues.push(`订单 ${order.id} 已退款但缺少 succeeded 退款记录`);
      if (refundEvents.length === 0) issues.push(`订单 ${order.id} 已退款但缺少 refund.succeeded 事件`);
      for (const row of refundRows) {
        if (row.amountCents > order.amountCents) {
          issues.push(`订单 ${order.id} 退款金额 ${row.amountCents} 分超过原订单金额 ${order.amountCents} 分`);
        }
      }
      for (const event of refundEvents) {
        if (!refundRows.some((row) => row.amountCents === event.amountCents)) {
          issues.push(`订单 ${order.id} 的 refund.succeeded 事件金额与退款记录不一致`);
        }
      }
    }
  }

  for (const refund of input.refunds) {
    if (refund.status !== 'succeeded') continue;
    const order = ordersById.get(refund.orderId);
    if (!order) issues.push(`退款 ${refund.id} 指向不存在的订单 ${refund.orderId}`);
    else if (order.status !== 'refunded') issues.push(`退款 ${refund.id} 已成功但订单 ${order.id} 状态为 ${order.status}`);
  }

  const paidOrders = input.orders.filter((order) => PAID_STATUSES.has(order.status));
  const refundedOrders = input.orders.filter((order) => order.status === 'refunded');
  const succeededRefunds = input.refunds.filter((refund) => refund.status === 'succeeded');
  const succeededPayments = input.paymentEvents.filter((event) => event.eventType === 'payment.succeeded');

  const dailyMap = new Map<string, ReconcileDayTotal>();
  const bucket = (date: string): ReconcileDayTotal => {
    const existing = dailyMap.get(date);
    if (existing) return existing;
    const created: ReconcileDayTotal = { date, paidOrders: 0, paidAmountCents: 0, refundedOrders: 0, refundedAmountCents: 0 };
    dailyMap.set(date, created);
    return created;
  };
  for (const order of paidOrders) {
    const day = bucket(dayOf(order.createdAt));
    day.paidOrders += 1;
    day.paidAmountCents += order.amountCents;
  }
  for (const refund of succeededRefunds) {
    const day = bucket(dayOf(refund.createdAt));
    day.refundedOrders += 1;
    day.refundedAmountCents += refund.amountCents;
  }

  return {
    consistent: issues.length === 0,
    issues,
    totals: {
      paidOrders: paidOrders.length,
      paidAmountCents: paidOrders.reduce((sum, order) => sum + order.amountCents, 0),
      succeededPayments: succeededPayments.length,
      refundedOrders: refundedOrders.length,
      refundedAmountCents: succeededRefunds.reduce((sum, refund) => sum + refund.amountCents, 0),
      succeededRefunds: succeededRefunds.length,
      orphanedEvents,
    },
    daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
