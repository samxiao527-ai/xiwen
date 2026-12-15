# H. 上传、移动端与故障恢复执行计划

> [返回总计划](../2026-12-06-prelaunch-execution.md)

**当前状态：** 未开始。

**交付物：** 用户可在手机完成真实流程，OCR 必须经校对，异常不会丢稿或重复执行。

**Files:**
- Create: `src/components/upload-confirmation.tsx`
- Create: `src/lib/uploads/recovery.ts`
- Modify: `src/components/upload-field.tsx`
- Modify: `src/lib/uploads.ts`
- Modify: `src/app/api/uploads/route.ts`
- Modify: `src/components/chat/chat-workspace.tsx`
- Test: `tests/unit/uploads.test.ts`
- Test: `tests/e2e/full-journey.spec.ts`
- Test: `tests/e2e/report-mobile.spec.ts`
- Test: `tests/integration/grading-crash-replay.test.ts`

### Task H1：OCR 校对和格式边界

- [ ] **H1.1 写失败测试。** 扫描 PDF、低清、旋转、遮挡、空文件、超限文件和 OCR 漏字必须显示明确状态，不得静默补写原文。
- [ ] **H1.2 增加校对页。** 图片/OCR 文本只有用户确认后才能进入评分；显示原图与提取文本，允许修改和返回。
- [ ] **H1.3 明示不支持项。** 扫描 PDF 无法可靠提取时引导转清晰图片或粘贴正文，不得把空文本当已识别。
- [ ] **H1.4 验证。** 至少 12 个真实样本通过上传流程；不支持或识别不可靠时 100% 有明确提示。

### Task H2：移动端与失败恢复

- [ ] **H2.1 移动端脚本。** 在 iOS Safari、Android Chrome、360/390px 完成登录、上传、支付、查看报告、追问和改写；不得有支付遮挡、横向溢出和输入丢失。
- [ ] **H2.2 异常脚本。** 覆盖断网、刷新、杀页面、重复点击、超时、服务异常、支付回调晚到；原稿和对话必须保留，任务可恢复。
- [ ] **H2.3 验证幂等。** 重复任务、重复报告、重复扣费、串稿均为 0；所有失败显示下一步。
- [ ] **H2.4 执行。** `npx vitest run tests/unit/uploads.test.ts tests/integration/grading-crash-replay.test.ts && npm run test:e2e -- tests/e2e/full-journey.spec.ts tests/e2e/report-mobile.spec.ts`。

**完成条件：** 核心移动流程通过；OCR 不经校对不能评分；所有故障均不丢稿、不重复扣费。
