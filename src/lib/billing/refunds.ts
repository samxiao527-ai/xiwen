import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSkuDefinition } from './catalog';
import { getOrderForUser, InvalidOrderTransitionError, OrderError, OrderNotFoundError } from './orders';

function throwRefundError(error: { message?: string } | null): never {
  const message = error?.message ?? '';
  if (message.includes('order_not_found')) throw new OrderNotFoundError();
  if (message.includes('refund_already_active')) throw new OrderError('refund_already_active', '该订单已有进行中的退款');
  if (message.includes('not_refundable')) throw new OrderError('not_refundable', '该订单不可退款');
  if (message.includes('refund_not_found')) throw new OrderError('refund_not_found', '退款不存在');
  if (message.includes('refund_not_requested')) throw new OrderError('refund_not_requested', '退款已审批，请勿重复操作');
  if (message.includes('refund_not_processing')) throw new OrderError('refund_not_processing', '退款不在处理中状态');
  if (message.includes('invalid_transition')) throw new InvalidOrderTransitionError(message);
  throw new OrderError('billing_unavailable', message || '退款服务暂时不可用');
}

// 退款规则（购买页与退款页必须向用户明示）：
// - 单篇详细报告：未生成有效报告可全额退款；已生成有效报告不可退。
// - 8 篇套餐：可退金额 = max(0, 69900 − 9900 × 已成功报告数) 分。
// - 平台故障造成的无效报告不计入已成功报告数；退款不删除已生成的学习记录。
// 已成功报告数来自权益账本（子计划 D 的 report_credit_reservations）；D 未接入前计数为 0。
export function computeRefundableCents(sku: string, succeededReportCount: number): number {
  const definition = getSkuDefinition(sku);
  if (!Number.isSafeInteger(succeededReportCount) || succeededReportCount < 0) {
    throw new RangeError('已成功报告数必须是非负整数');
  }
  const perReportCents = getSkuDefinition('single_report').amountCents;
  return Math.max(0, definition.amountCents - perReportCents * succeededReportCount);
}

// 人工退款管理员：邮箱白名单（BILLING_ADMIN_EMAILS，逗号分隔），未配置时无人是管理员。
export function isBillingAdmin(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!email) return false;
  const allowlist = (env.BILLING_ADMIN_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(email.trim().toLowerCase());
}

export type RefundStatus = 'requested' | 'rejected' | 'processing' | 'succeeded' | 'failed';

export interface Refund {
  id: string;
  orderId: string;
  userId: string;
  amountCents: number;
  reason: string;
  status: RefundStatus;
  requestedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  providerRefundId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RefundRow {
  id: string;
  order_id: string;
  user_id: string;
  amount_cents: number;
  reason: string;
  status: RefundStatus;
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  provider_refund_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapRefund(row: RefundRow): Refund {
  return {
    id: row.id,
    orderId: row.order_id,
    userId: row.user_id,
    amountCents: row.amount_cents,
    reason: row.reason,
    status: row.status,
    requestedBy: row.requested_by,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    providerRefundId: row.provider_refund_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// 用户提交退款请求：金额按退款规则由服务端计算（已成功报告数来自权益账本，D 接入前为 0）。
export async function requestRefund(input: {
  userId: string;
  orderId: string;
  reason: string;
  succeededReportCount?: number;
}): Promise<Refund> {
  const order = await getOrderForUser(input.userId, input.orderId);
  if (!order) throw new OrderNotFoundError();
  const amountCents = computeRefundableCents(order.sku, input.succeededReportCount ?? 0);
  if (amountCents <= 0) throw new OrderError('not_refundable', '该订单无可退金额');
  const { data, error } = await createSupabaseAdminClient().rpc('request_refund', {
    p_order_id: input.orderId,
    p_user_id: input.userId,
    p_amount_cents: amountCents,
    p_reason: input.reason,
  });
  if (error) throwRefundError(error);
  return mapRefund(data as RefundRow);
}

// 管理员审批：批准 → processing + 订单 refund_pending；拒绝 → rejected，订单保持 paid。
export async function decideRefund(input: { refundId: string; adminId: string; approve: boolean }): Promise<Refund> {
  const { data, error } = await createSupabaseAdminClient().rpc('decide_refund', {
    p_refund_id: input.refundId,
    p_admin_id: input.adminId,
    p_approve: input.approve,
  });
  if (error) throwRefundError(error);
  return mapRefund(data as RefundRow);
}

// 渠道退款提交后登记渠道退款单号；可安全重试。
export async function markRefundSubmitted(refundId: string, providerRefundId: string): Promise<Refund> {
  const { data, error } = await createSupabaseAdminClient().rpc('mark_refund_submitted', {
    p_refund_id: refundId,
    p_provider_refund_id: providerRefundId,
  });
  if (error) throwRefundError(error);
  return mapRefund(data as RefundRow);
}

export async function getRefundById(refundId: string): Promise<Refund | null> {
  const { data, error } = await createSupabaseAdminClient().from('refunds').select('*').eq('id', refundId).maybeSingle();
  if (error) throwRefundError(error);
  return data ? mapRefund(data as RefundRow) : null;
}

export async function listRefundsForUser(userId: string): Promise<Refund[]> {
  const { data, error } = await createSupabaseAdminClient()
    .from('refunds')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throwRefundError(error);
  return ((data ?? []) as RefundRow[]).map(mapRefund);
}
