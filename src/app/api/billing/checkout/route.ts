import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { getSkuDefinition, UnknownSkuError } from '@/lib/billing/catalog';
import { createOrder, OrderError } from '@/lib/billing/orders';
import {
  getPaymentProvider,
  PaymentProviderRequestError,
  PaymentProviderUnavailableError,
} from '@/lib/billing/provider';

// 客户端只传 sku 与幂等键；价格永远取服务端 catalog，任何客户端金额字段都被忽略。
const checkoutSchema = z.object({
  sku: z.string().min(1),
  idempotencyKey: z.string().trim().min(1).max(200),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = checkoutSchema.parse(await parseJsonBody(request));
    const provider = getPaymentProvider();
    const definition = getSkuDefinition(body.sku);
    const { order, replayed } = await createOrder({
      userId: user.id,
      sku: definition.sku,
      provider: provider.name,
      idempotencyKey: body.idempotencyKey,
    });
    if (order.status !== 'pending') {
      return Response.json({ error: '订单已支付或已关闭，请查询订单状态', order }, { status: 409 });
    }
    const notifyUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? new URL(request.url).origin}/api/billing/webhook`;
    const payment = await provider.createPayment({
      orderId: order.id,
      amountCents: order.amountCents,
      description: definition.name,
      notifyUrl,
    });
    return Response.json({ order, paymentUrl: payment.paymentUrl, replayed });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '请求内容过大' }, { status: 413 });
    if (error instanceof UnknownSkuError) return Response.json({ error: '未知商品' }, { status: 400 });
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    if (error instanceof PaymentProviderUnavailableError) {
      return Response.json({ error: '支付暂未开通，请稍后再试' }, { status: 503 });
    }
    if (error instanceof PaymentProviderRequestError) {
      return Response.json({ error: '支付渠道暂时不可用，请稍后重试' }, { status: 502 });
    }
    if (error instanceof OrderError) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ error: '暂时无法创建支付，请稍后重试' }, { status: 500 });
  }
}
