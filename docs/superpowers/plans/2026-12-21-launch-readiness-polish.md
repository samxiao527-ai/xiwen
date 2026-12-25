# 析文首发打磨 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 接通付费权益与购买闭环，并消除注册、上传和移动阅读中的首发高影响问题。

**Architecture:** 复用现有订单状态机、entitlement RPC、checkout API 和 React 组件。交易修改只发生在 billing／entitlement 边界；页面只读取服务端余额并调用现有接口，不在客户端计算价格或权益。

**Tech Stack:** Next.js 16、React 19、TypeScript、Supabase、Vitest、Playwright。

## Global Constraints

- 保留当前工作树中已有的 24 个修改文件和新增文件，不覆盖、不回退无关改动。
- 商品固定为单篇 99 元、90 天 8 篇 699 元；金额只取服务端 catalog。
- 不新增依赖，不重写支付、权益、认证、报告生成或设计系统。
- 先写失败回归，再写最小实现；不执行 git commit、不发布、不触碰生产数据。
- 真实微信、Supabase、邮件和模型验收与本地代码验证分开报告。

---

### Task 1: 支付履约、退款计数与生产旁路

**Files:**
- Modify: `src/lib/billing/fulfillment.ts`
- Modify: `src/lib/entitlements/service.ts`
- Modify: `src/lib/billing/refunds.ts`
- Modify: `src/lib/auth-bypass-shared.ts`
- Test: `tests/integration/billing-fulfillment.test.ts`
- Test: `tests/integration/billing-orders.test.ts`
- Test: `tests/unit/auth-bypass.test.ts`

**Interfaces:**
- Consumes: `getSkuDefinition(sku)`、`grantReportCredits(input)`、`revokeReportCredits(orderId, reason)`。
- Produces: `fulfillPaidOrder(order): Promise<void>`、`revokeRefundedOrderEntitlements(order): Promise<void>`、`getSucceededReportCount(userId: string, orderId: string): Promise<number>`。

- [ ] **Step 1: 写支付到账与重放回归**

创建真实 webhook 集成测试，不 mock fulfillment。支付 `single_report` 后断言余额为 1，重放同一事件后仍为 1；`bundle_8_reports_90d` 首次支付后余额为 8。

```ts
await postEvent(body);
expect((await getReportCreditBalance(user.id)).remainingCredits).toBe(1);
await postEvent(body);
expect((await getReportCreditBalance(user.id)).remainingCredits).toBe(1);
```

- [ ] **Step 2: 运行并确认失败**

Run: `npx vitest run tests/integration/billing-fulfillment.test.ts`
Expected: 若本地 Supabase 已启动，支付后余额为 0，断言失败；不得接受 skip 作为通过。

- [ ] **Step 3: 实现最小履约**

```ts
export async function fulfillPaidOrder(order: Order): Promise<void> {
  const definition = getSkuDefinition(order.sku);
  const expiresAt = definition.validDays === null
    ? null
    : new Date(Date.now() + definition.validDays * 24 * 60 * 60 * 1000).toISOString();
  await grantReportCredits({
    userId: order.userId,
    orderId: order.id,
    kind: definition.sku,
    totalCredits: definition.reportCredits,
    expiresAt,
  });
}

export async function revokeRefundedOrderEntitlements(order: Order): Promise<void> {
  await revokeReportCredits(order.id, 'refund_succeeded');
}
```

- [ ] **Step 4: 写退款真实计数回归并接通服务端查询**

在 `service.ts` 查询 `report_credit_reservations`，条件为本人、本订单、`status=committed`，使用 `{ count: 'exact', head: true }`；`requestRefund` 在未显式传测试计数时调用该函数。集成测试先提交并成功一份报告，再申请 8 篇套餐退款，断言金额为 `69900 - 9900`，不是 69900。

```ts
const amountCents = computeRefundableCents(
  order.sku,
  input.succeededReportCount ?? await getSucceededReportCount(input.userId, input.orderId),
);
```

- [ ] **Step 5: 写生产旁路回归并硬禁用**

在已有环境测试中加入 `NODE_ENV=production + AUTH_BYPASS=1 + localhost`，断言 `isAuthBypassHost` 为 false；实现仅在非生产且开关与本机 Host 同时成立时返回 true。恢复测试环境变量后运行：

Run: `npx vitest run tests/unit/auth-bypass.test.ts tests/integration/billing-fulfillment.test.ts tests/integration/billing-orders.test.ts`
Expected: 全部执行且 PASS。

### Task 2: 购买闭环与注册接力

**Files:**
- Create: `src/components/billing/checkout-buttons.tsx`
- Modify: `src/app/reports/new/page.tsx`
- Modify: `src/components/essay-composer.tsx`
- Modify: `src/app/reports/[id]/page.tsx`
- Modify: `src/components/marketing/marketing-home.tsx`
- Modify: `src/components/marketing/marketing-nav.tsx`
- Modify: `src/app/login/page.tsx`
- Modify: `src/components/auth-panel.tsx`
- Test: `tests/e2e/billing-flow.spec.ts`
- Test: `tests/e2e/marketing-auth.spec.ts`

**Interfaces:**
- Consumes: `POST /api/billing/checkout` 请求 `{ sku, idempotencyKey }`，响应 `{ paymentUrl, order }`；`getReportCreditBalance(userId)`。
- Produces: `CheckoutButtons({ className?: string }): JSX.Element`；`EssayComposer` 新增 `remainingCredits: number`；`AuthPanel` 新增 `initialView?: 'login' | 'register'`。

- [ ] **Step 1: 写购买失败与成功回归**

E2E mock checkout：成功时返回受控 `paymentUrl` 并断言跳转；失败时返回 503，断言显示“支付暂未开通，请稍后再试”，正文保留。无余额时断言出现“单篇 99 元”和“8 篇 699 元”，有余额时断言“本次消耗 1 次｜剩余 X 次”。

- [ ] **Step 2: 实现客户端购买组件**

组件内用 `crypto.randomUUID()` 创建并保留每个 SKU 的幂等键；仅当响应 `response.ok && typeof paymentUrl === 'string'` 时执行 `window.location.assign(paymentUrl)`。请求期间禁用两个按钮，失败显示接口错误并允许重试，不渲染任何客户端金额计算逻辑。

- [ ] **Step 3: 余额前置与未解锁页购买**

`new/page.tsx` 并行读取报告历史和余额，把 `remainingCredits` 传给 composer。提交区在生成按钮上方展示扣次信息；无余额时显示 `CheckoutButtons`。未解锁报告页用同一购买组件替换只有“返回对话”的死端，保留免费答疑链接。

- [ ] **Step 4: 统一获客与注册状态**

首页主 CTA 改为“批改我的作文”，链接 `/login?view=register&next=/reports/new`；次 CTA 改为“打开完整样例”，链接 `/sample-report`；底部 CTA 与导航保持同一主路径。`LoginPage` 仅在 `view === 'register'` 时传 `initialView="register"`，其他值默认登录。

注册成功时用状态区替代可重复提交的表单，固定展示：

```tsx
<ol>
  <li>查收验证邮件，并检查垃圾邮件。</li>
  <li>点击邮件中的验证链接。</li>
  <li>验证后继续新建报告。</li>
</ol>
```

- [ ] **Step 5: 运行购买与认证回归**

Run: `npm run test:e2e -- tests/e2e/billing-flow.spec.ts tests/e2e/marketing-auth.spec.ts`
Expected: 两条核心路径 PASS；支付 webhook 后同时断言真实权益到账，退款后断言剩余权益回收。

### Task 3: 上传保护与移动端报告

**Files:**
- Modify: `src/components/essay-composer.tsx`
- Modify: `src/components/upload-field.tsx`
- Modify: `src/app/report-workspace.css`
- Test: `tests/e2e/full-journey.spec.ts`
- Test: `tests/e2e/report-workspace.spec.ts`

**Interfaces:**
- Consumes: 现有 `UploadField.onText(text)` 和报告工作区 DOM。
- Produces: `UploadField` 新增可选 `disabled?: boolean`；composer 内统一 `replaceEssayText(current, next, apply)` 保护非空正文。

- [ ] **Step 1: 写覆盖与提交锁定回归**

先粘贴正文，再触发文件解析结果；未确认时断言原文不变，确认后才替换。生成请求未返回时断言输入、上传和保存草稿不可编辑，并显示“本次提交内容已锁定，生成完成后可继续修改”。

- [ ] **Step 2: 实现最小输入保护**

将上传控件放到对应正文之前，提示“上传作文并自动填入，或直接粘贴到下方”。非空正文使用一次确认替换；解析失败不产生确认、不改变正文。用 `phase !== 'idle'` 派生 `disabled`／`readOnly`，不要在提交成功前清空内容。

- [ ] **Step 3: 写移动阅读样式回归并修改 CSS**

在 390×844 和 768×1024 下打开报告，断言 `document.documentElement.scrollWidth <= window.innerWidth`，当前反馈面板不采用固定高度内滚动，且“按建议修改”可见。移动媒体查询中设置：

```css
.report-workspace__grid,
.report-workspace__panel,
.report-workspace__scroll {
  block-size: auto;
  max-block-size: none;
  overflow: visible;
}
```

仅覆盖实际存在的类名；桌面样式保持不变，移动端下一行动使用现有 `position: sticky; bottom: 0`。

- [ ] **Step 4: 最终验证**

Run: `npm run lint && npm run typecheck`
Expected: PASS。

Run: `npx vitest run tests/unit/auth-bypass.test.ts tests/integration/billing-fulfillment.test.ts tests/integration/billing-orders.test.ts tests/integration/entitlements.test.ts`
Expected: 非 skip 且 PASS。

Run: `npm run test:e2e -- tests/e2e/billing-flow.spec.ts tests/e2e/marketing-auth.spec.ts tests/e2e/full-journey.spec.ts tests/e2e/report-workspace.spec.ts`
Expected: PASS，无横向溢出或上传覆盖回归。

Run: `npm run build`
Expected: Next.js 生产构建成功。若外部环境导致测试无法运行，明确报告阻断，不声明上市验收通过。
