# G. 上线闸门与收费灰度执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 未开始。

**交付物：** 可审计的上线决定、首批真实订单、回滚与客服记录。

**Files:**
- Create: `docs/operations/launch-checklist.md`
- Create: `docs/operations/rollback-runbook.md`
- Create: `docs/operations/support-refund-runbook.md`
- Create: `docs/acceptance/go-no-go.md`
- Create: `scripts/check-launch-readiness.ts`
- Test: `tests/e2e/full-journey.spec.ts`

- [ ] **G1. 自动检查配置。** 脚本检查生产环境变量存在、`AUTH_BYPASS` 关闭、支付不使用 Fake、知识库健康、必要迁移版本和错误监控 DSN；缺失即非零退出。
- [ ] **G2. 人工签署六闸门。** 支付权益、权限绕过、数据安全、内容可信、真实质量、生产运维分别附测试证据，不能以口头确认代替。
- [ ] **G3. 小范围开放。** 仅邀请 20 名种子用户，保持每日订单和免费答疑上限；观察支付、报告成功率、改写、退款、成本与投诉。
- [ ] **G4. 获得首批真实证据。** 目标 10 笔非亲友单篇订单和 3 笔套餐订单；不通过全额返现制造订单。
- [ ] **G5. 演练回滚。** 出现重复扣费、跨用户数据、伪造出处或严重数据丢失时，立即关闭新支付和详细报告生成，保留现有报告只读访问，并按 runbook 回滚、退款和通知。
- [ ] **G6. 最终验证。** `npm run verify && npm run knowledge:verify && npm run knowledge:health && npm run acceptance:live`，所有命令实际执行成功；Supabase 依赖测试不得显示跳过。

**完成条件：** 六项闸门都有证据，首批订单无错扣/重复扣费，客服与回滚演练通过后才逐步扩大流量。
