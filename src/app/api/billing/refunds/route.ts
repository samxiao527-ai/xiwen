import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { getOrderForUser, OrderError, OrderNotFoundError } from '@/lib/billing/orders';
import {
  decideRefund,
  getRefundById,
  isBillingAdmin,
  listRefundsForUser,
  markRefundSubmitted,
  requestRefund,
} from '@/lib/billing/refunds';
import {
  getPaymentProvider,
  PaymentProviderRequestError,
  PaymentProviderUnavailableError,
} from '@/lib/billing/provider';

const requestRefundSchema = z.object({
  orderId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

const decideRefundSchema = z.object({
  refundId: z.string().uuid(),
  approve: z.boolean(),
});

function refundErrorResponse(error: unknown): Response {
  if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
  if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
  if (error instanceof z.ZodError) {
    return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
  }
  if (error instanceof OrderNotFoundError) return Response.json({ error: '订单不存在' }, { status: 404 });
  if (error instanceof OrderError) {
    if (error.code === 'not_refundable') return Response.json({ error: error.message }, { status: 400 });
    if (error.code === 'refund_already_active') return Response.json({ error: error.message }, { status: 409 });
    if (error.code === 'refund_not_found') return Response.json({ error: '退款不存在' }, { status: 404 });
    if (error.code === 'refund_not_requested') return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: error.message }, { status: 500 });
  }
  if (error instanceof PaymentProviderUnavailableError) {
    return Response.json({ error: '支付渠道不可用，退款暂未提交' }, { status: 503 });
  }
  if (error instanceof PaymentProviderRequestError) {
    return Response.json({ error: '支付渠道暂时不可用，退款提交失败可重试' }, { status: 502 });
  }
  return Response.json({ error: '退款服务暂时不可用，请稍后重试' }, { status: 500 });
}

// 用户提交退款请求；金额由服务端按退款规则计算，用户不能指定金额或状态。
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = requestRefundSchema.parse(await parseJsonBody(request));
    const refund = await requestRefund({ userId: user.id, orderId: body.orderId, reason: body.reason });
    return Response.json({ refund }, { status: 201 });
  } catch (error) {
    return refundErrorResponse(error);
  }
}

export async function GET() {
  try {
    const user = await requireUser();
    const refunds = await listRefundsForUser(user.id);
    return Response.json({ refunds });
  } catch (error) {
    return refundErrorResponse(error);
  }
}

// 授权管理员审批退款。批准后调用渠道退款并登记渠道单号；
// 渠道调用失败时退款保持 processing，管理员用同一请求重试即可（不会重复审批）。
export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    if (!isBillingAdmin(user.email)) return Response.json({ error: '无权审批退款' }, { status: 403 });
    const body = decideRefundSchema.parse(await parseJsonBody(request));

    let refund = await getRefundById(body.refundId);
    if (!refund) return Response.json({ error: '退款不存在' }, { status: 404 });

    if (body.approve) {
      if (refund.status === 'requested') {
        refund = await decideRefund({ refundId: refund.id, adminId: user.id, approve: true });
      } else if (refund.status !== 'processing') {
        return Response.json({ error: '退款已处理，请勿重复审批' }, { status: 409 });
      }
      const order = await getOrderForUser(refund.userId, refund.orderId);
      if (!order) return Response.json({ error: '订单不存在' }, { status: 404 });
      const provider = getPaymentProvider();
      const submission = await provider.createRefund({
        orderId: order.id,
        providerOrderId: order.providerOrderId,
        refundId: refund.id,
        amountCents: refund.amountCents,
        totalCents: order.amountCents,
        reason: refund.reason,
      });
      refund = await markRefundSubmitted(refund.id, submission.providerRefundId);
    } else {
      refund = await decideRefund({ refundId: refund.id, adminId: user.id, approve: false });
    }
    return Response.json({ refund });
  } catch (error) {
    return refundErrorResponse(error);
  }
}
