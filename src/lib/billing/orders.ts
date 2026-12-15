import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSkuDefinition, type SkuId } from './catalog';

export type OrderStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refund_pending' | 'refunded';
export type BillingProviderName = 'fake' | 'wechat';

export interface Order {
  id: string;
  userId: string;
  sku: SkuId;
  amountCents: number;
  currency: string;
  status: OrderStatus;
  provider: BillingProviderName;
  providerOrderId: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// 订单状态机：pending → paid/failed/cancelled；paid → refund_pending → refunded。
const LEGAL_TRANSITIONS: ReadonlyMap<OrderStatus, readonly OrderStatus[]> = new Map([
  ['pending', ['paid', 'failed', 'cancelled']],
  ['paid', ['refund_pending']],
  ['failed', []],
  ['cancelled', []],
  ['refund_pending', ['refunded']],
  ['refunded', []],
]);

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return LEGAL_TRANSITIONS.get(from)?.includes(to) ?? false;
}

export class OrderError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'OrderError';
  }
}

export class OrderNotFoundError extends OrderError {
  constructor() {
    super('order_not_found', '订单不存在');
    this.name = 'OrderNotFoundError';
  }
}

export class InvalidOrderTransitionError extends OrderError {
  constructor(detail: string) {
    super('invalid_transition', `非法订单状态流转（${detail}）`);
    this.name = 'InvalidOrderTransitionError';
  }
}

function throwOrderError(error: { message?: string } | null): never {
  const message = error?.message ?? '';
  if (message.includes('order_not_found')) throw new OrderNotFoundError();
  if (message.includes('invalid_transition')) throw new InvalidOrderTransitionError(message);
  if (message.includes('idempotency_conflict')) throw new OrderError('idempotency_conflict', '相同幂等键对应的商品不一致');
  if (message.includes('amount_mismatch')) throw new OrderError('amount_mismatch', '回调金额与订单金额不一致');
  if (message.includes('refund_not_pending')) throw new OrderError('refund_not_pending', '没有待处理的退款');
  throw new OrderError('billing_unavailable', message || '订单服务暂时不可用');
}

interface OrderRow {
  id: string;
  user_id: string;
  sku: SkuId;
  amount_cents: number;
  currency: string;
  status: OrderStatus;
  provider: BillingProviderName;
  provider_order_id: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapOrder(row: OrderRow): Order {
  return {
    id: row.id,
    userId: row.user_id,
    sku: row.sku,
    amountCents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    provider: row.provider,
    providerOrderId: row.provider_order_id,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createOrder(input: {
  userId: string;
  sku: string;
  provider: BillingProviderName;
  idempotencyKey: string;
}): Promise<{ order: Order; replayed: boolean }> {
  // 金额只取服务端 catalog，客户端传来的任何价格字段在进入本函数前已被丢弃。
  const definition = getSkuDefinition(input.sku);
  const { data, error } = await createSupabaseAdminClient().rpc('create_order', {
    p_user_id: input.userId,
    p_sku: definition.sku,
    p_amount_cents: definition.amountCents,
    p_provider: input.provider,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) throwOrderError(error);
  const row = (Array.isArray(data) ? data[0] : data) as (OrderRow & { replayed: boolean }) | undefined;
  if (!row) throw new OrderError('billing_unavailable', '创建订单未返回结果');
  return { order: mapOrder(row), replayed: row.replayed };
}

export async function transitionOrder(
  orderId: string,
  to: OrderStatus,
  options: { providerOrderId?: string } = {},
): Promise<Order> {
  const { data, error } = await createSupabaseAdminClient().rpc('transition_order', {
    p_order_id: orderId,
    p_to: to,
    p_provider_order_id: options.providerOrderId ?? null,
  });
  if (error) throwOrderError(error);
  if (!data) throw new OrderError('billing_unavailable', '流转订单未返回结果');
  return mapOrder(data as OrderRow);
}

export async function getOrderForUser(userId: string, orderId: string): Promise<Order | null> {
  const { data, error } = await createSupabaseAdminClient()
    .from('orders')
    .select('*')
    .eq('user_id', userId)
    .eq('id', orderId)
    .maybeSingle();
  if (error) throwOrderError(error);
  return data ? mapOrder(data as OrderRow) : null;
}

export async function listOrdersForUser(userId: string): Promise<Order[]> {
  const { data, error } = await createSupabaseAdminClient()
    .from('orders')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throwOrderError(error);
  return ((data ?? []) as OrderRow[]).map(mapOrder);
}

export interface AppliedPaymentEvent {
  order: Order;
  applied: boolean;
  transitioned: boolean;
}

// 支付/退款回调落库：幂等键为 (provider, providerEventId)，状态流转与事件落库在同一事务。
export async function applyPaymentEvent(input: {
  provider: BillingProviderName;
  providerEventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded';
  orderId: string;
  amountCents: number;
  providerOrderId?: string;
  refundId?: string;
  providerRefundId?: string;
  payload: unknown;
}): Promise<AppliedPaymentEvent> {
  const { data, error } = await createSupabaseAdminClient().rpc('apply_payment_event', {
    p_provider: input.provider,
    p_provider_event_id: input.providerEventId,
    p_event_type: input.type,
    p_order_id: input.orderId,
    p_amount_cents: input.amountCents,
    p_provider_order_id: input.providerOrderId ?? null,
    p_refund_id: input.refundId ?? null,
    p_provider_refund_id: input.providerRefundId ?? null,
    p_payload: JSON.parse(JSON.stringify(input.payload ?? {})),
  });
  if (error) throwOrderError(error);
  const row = (Array.isArray(data) ? data[0] : data) as (OrderRow & { applied: boolean; transitioned: boolean }) | undefined;
  if (!row) throw new OrderError('billing_unavailable', '回调处理未返回结果');
  return { order: mapOrder(row), applied: row.applied, transitioned: row.transitioned };
}
