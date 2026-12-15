# B. 免费答疑执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 进行中：代码审查已通过；真实 Supabase 迁移、集成与 E2E 验收仍阻塞。

**交付物：** 真正可用但无法被套取详细报告的免费答疑，以及可观测的用量与成本。

**Files:**
- Create: `src/lib/qa/access.ts`
- Create: `src/lib/usage/service.ts`
- Create: `src/lib/usage/types.ts`
- Create: `supabase/migrations/0009_usage_limits.sql`
- Modify: `src/lib/qa/schema.ts`
- Modify: `src/lib/qa/service.ts`
- Modify: `src/app/api/ask/route.ts`
- Modify: `src/app/api/chat/route.ts`
- Test: `tests/unit/qa-access.test.ts`
- Test: `tests/integration/usage-limits.test.ts`
- Test: `tests/e2e/qa-flow.spec.ts`

**Interfaces:**
- Produces: `reserveFreeQa(userId: string, requestId: string): Promise<FreeQaReservation>`，在事务内原子占用一次额度，重复 `requestId` 返回原预占。
- Produces: `commitFreeQaUsage(input: { reservationId: string; inputTokens: number; outputTokens: number; costCny: number }): Promise<void>`。
- Produces: `releaseFreeQaReservation(reservationId: string, reason: string): Promise<void>`，模型失败时释放预占但保留成本事件。
- Produces: `FreeQaDeniedError`，API 映射为 402（需要详细报告）或 429（超过配额）。

### Task B1：收缩输入与输出边界

- [ ] **B1.1 先写失败测试。** 覆盖 1,001 字问题、整篇 A–D 请求、分 Criterion 连续套取、10,000 字段落和提示词绕过；预期免费层不接受。
- [ ] **B1.2 运行测试确认失败。** `npx vitest run tests/unit/qa-access.test.ts`。
- [ ] **B1.3 实现确定性输入边界。** 将 `qaInputSchema` 的 `question` 改为 `max(1_000)`，免费路径移除 `paragraph`；`access.ts` 只返回 `general_qa` 或 `requires_report`，不得调用模型决定权限。
- [ ] **B1.4 限制输出结构。** 免费结果沿用有出处的 `claims`，禁止 `paragraphFeedback` 和任何 Criterion 分数对象；命中详细报告需求时返回固定升级文案和匿名示例入口。
- [ ] **B1.5 回归。** `npx vitest run tests/unit/qa-access.test.ts tests/unit/qa-service.test.ts tests/security/prompt-injection.test.ts`，预期 PASS。

### Task B2：建立原子配额

- [ ] **B2.1 写数据库测试。** 同一用户同一自然日第 1–5 次成功提交、第 6 次预占返回 429；两个并发请求不能同时获得最后一个名额；模型失败释放预占、记录成本但不消耗用户可用次数；同一请求重试返回原预占。
- [ ] **B2.2 新建迁移。** `0009_usage_limits.sql` 创建 `usage_counters`、`usage_reservations` 与 `usage_events`，以 `(user_id, usage_date, kind)` 唯一约束原子预占，以 `(user_id, request_id)` 保证请求幂等，RLS 禁止客户端直接写。
- [ ] **B2.3 接入路由。** `/api/ask` 和 `/api/chat` 的免费路径在生成前调用 `reserveFreeQa`，成功后调用 `commitFreeQaUsage`，失败调用 `releaseFreeQaReservation`；`clientRequestId` 防止重试重复计数，服务异常时通过预占状态和租约超时恢复，不能永久占用额度。
- [ ] **B2.4 验证。** `npx vitest run tests/integration/usage-limits.test.ts tests/integration/chat-api.test.ts`，预期 PASS，且确认 Supabase 集成测试未跳过。

### Task B3：补滥用防护与成本记录

- [ ] **B3.1 增加全 API 限流。** 按用户、IP、路由设置独立窗口；认证失败、上传、答疑、报告分别限流，429 返回可理解的重试时间。
- [ ] **B3.2 增加预算熔断。** 记录输入/输出 token、OCR、检索和重试成本；达到环境变量 `MODEL_DAILY_BUDGET_CNY` 后停止非必要免费生成，付费任务显示可恢复状态。
- [ ] **B3.3 端到端验收。** 用户免费提问、查看出处、命中详细报告升级、超过 5 次、次日恢复；运行 `npm run test:e2e -- tests/e2e/qa-flow.spec.ts`。

**完成条件：** 免费问题有实际价值；整篇详细报告无法通过任何聊天入口套取；用量和成本均可查询。
