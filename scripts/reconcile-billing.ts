// 按日核对订单 / 支付事件 / 退款：金额或状态不一致时以非零退出码结束。
// 用法：npx tsx scripts/reconcile-billing.ts [--env .env.local]
import { createClient } from '@supabase/supabase-js';
import { loadProjectEnv } from './env';
import { reconcileBilling, type ReconcileInput } from '../src/lib/billing/reconcile';

const envIndex = process.argv.indexOf('--env');
loadProjectEnv(envIndex >= 0 ? process.argv[envIndex + 1] : '.env.local');

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

// PostgREST max_rows 会静默截断 limit（本地 config.toml 为 1000）：按 id 排序分页拉全量。
async function fetchAll(table: 'orders' | 'payment_events' | 'refunds', columns: string) {
  const pageSize = 1000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await admin
      .from(table)
      .select(columns)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) {
      console.error(`读取 ${table} 失败：${error.message}`);
      process.exit(1);
    }
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < pageSize) break;
  }
  return rows;
}

const [orderRows, eventRows, refundRows] = await Promise.all([
  fetchAll('orders', 'id, user_id, sku, amount_cents, status, created_at'),
  fetchAll('payment_events', 'id, provider, provider_event_id, event_type, order_id, amount_cents, created_at'),
  fetchAll('refunds', 'id, order_id, amount_cents, status, created_at'),
]);

const input: ReconcileInput = {
  orders: orderRows.map((row) => ({
    id: row.id as string,
    userId: row.user_id as string,
    sku: row.sku as string,
    amountCents: row.amount_cents as number,
    status: row.status as string,
    createdAt: row.created_at as string,
  })),
  paymentEvents: eventRows.map((row) => ({
    id: row.id as string,
    provider: row.provider as string,
    providerEventId: row.provider_event_id as string,
    eventType: row.event_type as string,
    orderId: row.order_id as string | null,
    amountCents: row.amount_cents as number | null,
    createdAt: row.created_at as string,
  })),
  refunds: refundRows.map((row) => ({
    id: row.id as string,
    orderId: row.order_id as string,
    amountCents: row.amount_cents as number,
    status: row.status as string,
    createdAt: row.created_at as string,
  })),
};

const result = reconcileBilling(input);
console.log('=== billing 对账 ===');
console.log(`订单（已支付口径）：${result.totals.paidOrders} 笔，${(result.totals.paidAmountCents / 100).toFixed(2)} 元`);
console.log(`支付成功事件：${result.totals.succeededPayments} 条`);
console.log(`已退款订单：${result.totals.refundedOrders} 笔；成功退款 ${result.totals.succeededRefunds} 笔，${(result.totals.refundedAmountCents / 100).toFixed(2)} 元`);
if (result.totals.orphanedEvents > 0) {
  console.log(`历史无主支付事件（订单已随账号删除）：${result.totals.orphanedEvents} 条`);
}
for (const day of result.daily) {
  console.log(
    `${day.date}：支付 ${day.paidOrders} 笔 / ${(day.paidAmountCents / 100).toFixed(2)} 元；退款 ${day.refundedOrders} 笔 / ${(day.refundedAmountCents / 100).toFixed(2)} 元`,
  );
}
if (!result.consistent) {
  console.error(`\n发现 ${result.issues.length} 处不一致：`);
  for (const issue of result.issues) console.error(`- ${issue}`);
  process.exit(1);
}
console.log('账实一致。');
