import 'server-only';
import type { Order } from './orders';

// 履约与回收钩子（子计划 D 的唯一挂点）：
// - 两个钩子都由 webhook 路由以「至少一次」语义驱动：同一事件的重复投递会再次调用，
//   实现方必须按 order.id 幂等（D 的 grant/revoke 均以 order_id 为幂等键）。
// - fulfillPaidOrder 仅在订单当前为 paid 时调用；订单进入退款流程后不再驱动，防止旧回调重新发放。
// - revokeRefundedOrderEntitlements 仅在订单当前为 refunded 时调用（C3.1：成功退款后回收剩余次数）。
// C 阶段为空实现；D 在此注入权益发放与回收。
export async function fulfillPaidOrder(_order: Order): Promise<void> {
  void _order;
}

export async function revokeRefundedOrderEntitlements(_order: Order): Promise<void> {
  void _order;
}
