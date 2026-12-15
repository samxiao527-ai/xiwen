import { requireUser, UnauthorizedError } from '@/lib/auth';
import { listOrdersForUser, OrderError } from '@/lib/billing/orders';

export async function GET() {
  try {
    const user = await requireUser();
    const orders = await listOrdersForUser(user.id);
    return Response.json({ orders });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof OrderError) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ error: '暂时无法查询订单，请稍后重试' }, { status: 500 });
  }
}
