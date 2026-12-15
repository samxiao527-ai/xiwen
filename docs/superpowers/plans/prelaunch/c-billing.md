# C. 支付、订单与退款执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 代码与自动化测试完成（84 单元/集成 + 1 E2E + 对账全绿）；C2.5 真实商户 1 分测试单待商户资料到位后人工执行。

**交付物：** 两个 SKU 的真实交易闭环；生产前可通过 Fake Provider 完整测试。

**Files:**
- Create: `src/lib/billing/catalog.ts`
- Create: `src/lib/billing/provider.ts`
- Create: `src/lib/billing/fake-provider.ts`
- Create: `src/lib/billing/wechat-provider.ts`
- Create: `src/lib/billing/orders.ts`
- Create: `src/lib/billing/refunds.ts`
- Create: `src/app/api/billing/checkout/route.ts`
- Create: `src/app/api/billing/webhook/route.ts`
- Create: `src/app/api/billing/orders/route.ts`
- Create: `src/app/api/billing/refunds/route.ts`
- Create: `supabase/migrations/0010_billing.sql`
- Test: `tests/unit/billing-catalog.test.ts`
- Test: `tests/integration/billing-orders.test.ts`
- Test: `tests/integration/billing-webhook.test.ts`
- Test: `tests/e2e/billing-flow.spec.ts`

**Interfaces:**
- `PaymentProvider.createPayment(input): Promise<{ paymentUrl: string; providerOrderId: string }>`。
- `PaymentProvider.verifyAndParseWebhook(request: Request): Promise<PaymentEvent>`。
- `PaymentEvent` 仅允许 `payment.succeeded`、`payment.failed`、`refund.succeeded`。
- 服务端 catalog：`single_report = 9900` 分、`bundle_8_reports_90d = 69900` 分。

### Task C1：商品和订单状态机

- [x] **C1.1 写失败测试。** 客户端传 1 元仍按 catalog 收费；未知 SKU 拒绝；订单只能按 `pending → paid/failed/cancelled`、`paid → refund_pending → refunded` 流转。
- [x] **C1.2 新建迁移。** 创建 `orders`、`payment_events`、`refunds`；金额使用整数分；`provider_event_id` 唯一；RLS 仅允许本人读自己的订单，不允许客户端写状态。
- [x] **C1.3 实现订单服务。** 所有状态变更使用数据库事务和条件更新，返回当前订单而非盲目覆盖。
- [x] **C1.4 验证。** `npx vitest run tests/unit/billing-catalog.test.ts tests/integration/billing-orders.test.ts`。

### Task C2：支付与回调幂等

- [x] **C2.1 写 Fake Provider 测试。** 覆盖成功、失败、取消、重复成功、乱序失败、伪造签名、重放事件、支付成功但页面断网。
- [x] **C2.2 实现 checkout。** 登录用户选择 SKU，服务端创建订单和支付单；返回支付地址与订单号，不在此时发放权益。
- [x] **C2.3 实现 webhook。** 先验签，再以 `provider_event_id` 幂等落库，最后在事务内更新订单；只有 `payment.succeeded` 触发后续权益。
- [x] **C2.4 实现微信适配。** 使用商户 API v3 证书、商户号、应用 ID 和回调密钥；所有密钥仅在服务端环境变量中，未配置时返回明确不可用而不是切换 Fake。
- [ ] **C2.5 验证。** `npx vitest run tests/integration/billing-webhook.test.ts`；商户资料和回调连通性核验后，在不公开收款的受控生产环境完成一笔 1 分内部测试单、退款和对账，测试商品不得进入公开 catalog。

### Task C3：退款与客服

- [x] **C3.1 写退款规则。** 单篇未生成有效报告可退；套餐可退金额为 `max(0, 699 − 99 × 已成功报告数)` 元，成功退款后回收剩余次数；平台故障造成的无效报告不计使用次数。购买页和退款页必须明示计算方式，并保留适用法律要求的用户权利；退款不删除已生成学习记录。
- [x] **C3.2 实现人工退款。** 首版由授权管理员发起，记录原因、操作者、支付凭证和状态；用户可提交退款请求但不能自行改状态。
- [x] **C3.3 对账。** 增加按日订单/支付事件/退款核对脚本 `scripts/reconcile-billing.ts`，金额或状态不一致时非零退出。
- [x] **C3.4 验证。** `npx vitest run tests/integration/billing-orders.test.ts tests/e2e/billing-flow.spec.ts`，预期重复回调不多发权益、退款不多退余额。

**完成条件：** 真实测试支付、失败、重放、退款和对账全部通过；未配置生产商户时无法误开真实支付。
