# E. 账号、隐私与条款执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 开发与验证已完成（2026-12-07）。条款页/同意记录/注销/导出均有端到端证据；E1.4 两份资料的公开商业使用依据为人工阻塞项，已加机器闸门并转入上线闸门 G。

**交付物：** 用户能在购买前理解数据处理与退款规则，并能注销账号、删除内容和导出必要数据。

**Files:**
- Create: `src/app/privacy/page.tsx`
- Create: `src/app/terms/page.tsx`
- Create: `src/app/refunds/page.tsx`
- Create: `src/app/api/account/export/route.ts`
- Create: `src/app/api/account/delete/route.ts`
- Create: `src/lib/account/service.ts`
- Create: `supabase/migrations/0013_account_deletion.sql`
- Modify: `src/components/auth-panel.tsx`
- Modify: `src/components/ui/user-menu.tsx`
- Modify: `knowledge/manifest.json`
- Test: `tests/integration/account-deletion.test.ts`
- Test: `tests/e2e/auth.spec.ts`

### Task E1：发布真实条款和同意记录

- [x] **E1.1 写清数据流。** 隐私页列出账号、作文、报告、对话、支付记录的实际用途、保存期限、模型/OCR/云服务供应商、客服和删除渠道；不得复制与实现不符的模板。
- [x] **E1.2 写明 AI 与未成年人边界。** 明示 AI 局限、生成内容标识、非教师最终评价、不代写；按实际目标年龄落实监护人安排。
- [x] **E1.3 记录同意。** 在 Auth 用户元数据或独立表中保存条款版本和同意时间；退款规则必须在支付前再次展示，不只藏在页脚。
- [x] **E1.4 核验知识版权。** 两份内部试点资料只有在取得公开商业使用依据后才能改为 `commercial_ready`；否则公开版替换为获授权材料，并重新导入知识库。

### Task E2：注销、删除和导出

- [x] **E2.1 先写失败测试。** 注销必须二次确认；删除覆盖作文、版本、报告、对话、附件、记忆、草稿、配额和权益关联；支付记录仅保留必要字段，不保留作文内容。
- [x] **E2.2 实现导出。** 导出本人作文、报告、改写记录和订单的可读 JSON/ZIP，下载链接短时有效并再次鉴权。
- [x] **E2.3 实现删除编排。** 使用删除任务记录各阶段，失败可恢复；先撤销未使用权益，再删除内容，最后删除 Auth 账号；操作写审计日志。
- [x] **E2.4 验证。** `npx vitest run tests/integration/account-deletion.test.ts tests/integration/profile-api.test.ts && npm run test:e2e -- tests/e2e/auth.spec.ts`；数据库复查无残留学生内容和跨用户误删。

**完成条件：** 条款与真实数据流一致；知识资料具有公开使用依据；注销和导出均有端到端证据。
