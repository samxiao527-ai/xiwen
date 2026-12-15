# D. 权益核销与付费报告执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 已完成（独立审查通过，4 项 Important 已修复；全量 714/715，唯一失败为 B 域既有问题）。

**交付物：** 所有详细报告入口统一受权益保护，且并发、失败、退款时账实一致。

**Files:**
- Create: `src/lib/entitlements/service.ts`
- Create: `src/lib/entitlements/types.ts`
- Create: `supabase/migrations/0011_entitlements.sql`
- Create: `supabase/migrations/0012_paid_report_rls.sql`
- Modify: `src/app/api/reports/route.ts`
- Modify: `src/app/api/reports/[id]/route.ts`
- Modify: `src/app/reports/[id]/page.tsx`
- Modify: `src/app/api/tasks/[id]/run/route.ts`
- Modify: `src/app/api/tasks/[id]/retry/route.ts`
- Modify: `src/lib/chat/coordinator.ts`
- Test: `tests/integration/entitlements.test.ts`
- Test: `tests/integration/paid-reports.test.ts`
- Test: `tests/e2e/grading-flow.spec.ts`

**Interfaces:**
- `reserveReportCredit(userId, orderId, requestId): Promise<Reservation>`。
- `commitReportCredit(reservationId, reportId): Promise<void>`。
- `releaseReportCredit(reservationId, reason): Promise<void>`。
- `requireReportAccess(userId, reportId): Promise<void>`。

### Task D1：建立权益账本

- [x] **D1.1 写失败测试。** 单篇只能成功核销一次；套餐最多 8 次；90 天到期后拒绝；同一 `requestId` 重试不重复扣；失败返还；退款回收剩余次数。
- [x] **D1.2 新建迁移。** 创建 `entitlement_grants`、`report_credit_reservations`、`entitlement_ledger`，只追加账本，不提供客户端写权限。
- [x] **D1.3 实现预占—提交—释放。** 使用事务和行锁；`commit` 必须绑定最终 `reportId`，`release` 必须记录机器可读原因。
- [x] **D1.4 验证。** `npx vitest run tests/integration/entitlements.test.ts`，预期并发与重试后余额正确。

### Task D2：统一所有报告入口

- [x] **D2.1 写越权测试。** 无权益调用 `/api/reports`、聊天 `grade_essay`、任务 run/retry、报告 API、页面和导出均为 402/403；其他用户始终 403/404。
- [x] **D2.2 接入预占。** 创建 pending report 前预占；完整性校验成功后提交；任何未出有效报告的失败路径释放。
- [x] **D2.3 收紧 RLS。** 完整 `report_json` 不再允许所有者通过 PostgREST 直接读取；前端只经服务端授权接口取得完整报告。
- [x] **D2.4 报告追问。** 会话关联 report 时，服务端重新校验所有权和付费状态，并加载对应作文/报告上下文；免费通用聊天不能借此获得未购买报告。
- [x] **D2.5 验证。** `npx vitest run tests/integration/paid-reports.test.ts tests/integration/rls.test.ts && npm run test:e2e -- tests/e2e/grading-flow.spec.ts tests/e2e/report-history.spec.ts`。

**完成条件：** 免费用户无法经 API、数据库或历史链接读取完整报告；失败不扣次；查看和追问不重复扣次。
