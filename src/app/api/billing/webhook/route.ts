import { applyPaymentEvent, OrderError } from '@/lib/billing/orders';
import { fulfillPaidOrder, revokeRefundedOrderEntitlements } from '@/lib/billing/fulfillment';
import {
  getPaymentProvider,
  PaymentEventError,
  PaymentProviderUnavailableError,
  type PaymentEvent,
} from '@/lib/billing/provider';

// 支付渠道回调：验签 → 幂等落库 → 事务内流转订单 → 驱动履约/回收钩子。
// 返回非 2xx 时渠道会重试，因此所有完整性异常都必须抛错而不是吞掉。
// 钩子按「至少一次」驱动且实现方幂等：履约仅在订单当前 paid 时调用（退款后不重发），
// 回收仅在订单当前 refunded 时调用。
export async function POST(request: Request) {
  let event: PaymentEvent;
  try {
    event = await getPaymentProvider().verifyAndParseWebhook(request);
  } catch (error) {
    if (error instanceof PaymentEventError) return Response.json({ error: '回调验签失败' }, { status: 400 });
    if (error instanceof PaymentProviderUnavailableError) {
      return Response.json({ error: '支付渠道不可用' }, { status: 503 });
    }
    return Response.json({ error: '回调处理失败' }, { status: 500 });
  }

  try {
    const result = await applyPaymentEvent({
      provider: event.provider,
      providerEventId: event.providerEventId,
      type: event.type,
      orderId: event.orderId,
      amountCents: event.amountCents,
      providerOrderId: event.providerOrderId,
      refundId: event.refundId,
      providerRefundId: event.providerRefundId,
      payload: event.raw,
    });
    if (event.type === 'payment.succeeded' && result.order.status === 'paid') {
      await fulfillPaidOrder(result.order);
    }
    if (event.type === 'refund.succeeded' && result.order.status === 'refunded') {
      await revokeRefundedOrderEntitlements(result.order);
    }
    return Response.json({ code: 'SUCCESS', duplicate: !result.applied, transitioned: result.transitioned });
  } catch (error) {
    if (error instanceof OrderError && error.code === 'order_not_found') {
      return Response.json({ error: '订单不存在' }, { status: 404 });
    }
    if (error instanceof OrderError) {
      // 完整性拒绝（金额不符、无待处理退款等）：结构化告警，等待渠道重试与对账核对
      console.error('[billing] webhook 处理失败', {
        code: error.code,
        orderId: event.orderId,
        eventId: event.providerEventId,
        type: event.type,
      });
    }
    return Response.json({ error: '回调处理失败' }, { status: 500 });
  }
}
