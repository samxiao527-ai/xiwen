# I. 生产部署与运维执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 未开始。

**交付物：** 可恢复的后台任务、生产监控告警、审计日志、备份回滚和真实 CI 门禁。

**Files:**
- Create: `src/lib/observability/logger.ts`
- Create: `src/lib/observability/metrics.ts`
- Create: `src/app/api/jobs/run/route.ts`
- Create: `src/lib/jobs/service.ts`
- Create: `scripts/check-production.ts`
- Create: `scripts/backup-restore-check.ts`
- Create: `docs/operations/production-runbook.md`
- Modify: `src/lib/tasks/runner.ts`
- Modify: `vercel.json`
- Test: `tests/unit/task-runner.test.ts`
- Test: `tests/integration/tasks-api.test.ts`
- Test: `tests/e2e/chat-recovery.spec.ts`

### Task I1：可靠后台任务

- [ ] **I1.1 写后台测试。** 用户关闭页面后任务继续；worker 重复拉取、崩溃、超时和租约恢复不产生重复报告或权益核销。
- [ ] **I1.2 实现 worker。** `/api/jobs/run` 只接受带签名的工作调用，按租约领取任务并推进有限单元；Vercel cron/外部调度只负责唤醒，数据库仍是状态事实源。
- [ ] **I1.3 接死信告警。** 超过重试上限的任务进入失败状态，通知管理员并允许保留原稿的安全重试。
- [ ] **I1.4 验证。** `npx vitest run tests/unit/task-runner.test.ts tests/integration/tasks-api.test.ts tests/e2e/chat-recovery.spec.ts`。

### Task I2：日志、指标和预算

- [ ] **I2.1 结构化日志。** 记录 requestId、userId 的不可逆散列、订单号、任务号、状态和耗时；不得记录完整作文、密钥或支付敏感信息。
- [ ] **I2.2 审计事件。** 支付回调、权益变更、退款、权限拒绝、删除和管理员操作写入独立追加日志。
- [ ] **I2.3 指标告警。** 配置错误监控和可用性告警，至少覆盖登录失败、上传失败、报告失败、任务积压、支付异常、模型错误和每日成本。
- [ ] **I2.4 成本验收。** 单份成功报告包含模型、OCR、检索和全部重试成本，建议不超过实收净额 10%；免费答疑有月度硬预算。

### Task I3：生产迁移、备份和 CI

- [ ] **I3.1 配置生产。** 独立生产 Supabase、SMTP、域名、Magic Link 回调、模型和支付密钥；关闭开发旁路，预览与生产数据隔离。
- [ ] **I3.2 迁移知识库。** 备份后依次执行 0001–0013，导入正式获授权资料并生成 embedding；运行 `npm run knowledge:verify && npm run knowledge:health`。
- [ ] **I3.3 恢复演练。** 在隔离项目恢复最新备份，抽查作文、报告、订单和账本；记录恢复点、恢复时间和差异。
- [ ] **I3.4 配置 CI。** 每个候选版本实际执行 `npm run verify`，检查日志确认 Supabase 集成测试没有因缺变量跳过；失败不得部署。
- [ ] **I3.5 生产回归。** 真实生产环境完成登录、上传、支付、后台生成、刷新恢复、导出、退款、注销和越权测试，并演练关闭新支付与报告生成。

**完成条件：** 用户离开页面任务仍可靠完成；备份可恢复；监控有告警；CI 无静默跳过；生产回归和回滚均通过。
