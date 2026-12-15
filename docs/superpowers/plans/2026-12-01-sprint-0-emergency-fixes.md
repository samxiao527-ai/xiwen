# Sprint 0 Emergency Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 恢复批改链路的超时自动恢复与供应商回退，并保证考纲事实有锁定出处、知识库可自检、用户错误文案全中文。

**Architecture:** 保留现有 AI SDK、任务单元与 Supabase 持久化结构。模型调用统一经过有预算的主备执行器，任务以 `attempt_count` 和现有租约时间记录退避；考纲事实从锁定 rubric 确定性生成，检索仅作为资料可用性与出处门禁，不让生成模型补写事实。

**Tech Stack:** Next.js 16、TypeScript、Vercel AI SDK 7、Supabase、Vitest、Playwright。

**Spec:** `../../../../output/engineering-backlog-2026-12-01.md`（工作区 `output/engineering-backlog-2026-12-01.md`，Sprint 0 E01–E06）。

## Global Constraints

- 评分与分析默认超时 100s，`GRADING_TIMEOUT_MS` 可调；答疑与意图保持 35s。
- 主模型、回退模型和任务自动重试共享总预算，模型调用总数不得超过 3；退避为 30s/90s。
- 自动重试不得新增 revision/report，只有终态失败才能调用 `failReport`。
- 考纲事实仅来自锁定 JSON；检索为空或宕机时考纲问题一律拒答；通用写作建议不受影响。
- 用户可见错误和阶段名全中文；原始异常只写服务端日志；日志不得记录学生作文原文或 PII。
- 不新增依赖。当前目录不是 Git 仓库，因此省略所有提交步骤。

## Review Focus

- 主备一次执行消耗两次预算后，剩余任务重试只能再调用一次模型；由 Task 1 的预算测试固定。
- 退避到期前重复请求不得占用预算或报任务冲突；由 Task 1 的退避测试固定。
- Paper 1 HL 总分是两次应答合计 40，单篇应答 20；Paper 2 总分 30；由 Task 3 的 20 问参数化测试固定。
- 检索不可用但锁定 JSON 仍在时仍必须拒答，不能绕过资料门禁；由 Task 3 的宕机测试固定。
- 空检索日志不得包含评分 prompt 中的学生原文；由 Task 4 的日志测试固定。

---

### Task 1: E01/E02 模型预算、超时与任务自动恢复

**Files:**
- Modify: `src/lib/ai.ts`
- Modify: `src/lib/grading/service.ts`
- Modify: `src/lib/tasks/runner.ts`
- Modify: `src/lib/tasks/store.ts`
- Modify: `src/components/chat/task-status.tsx`
- Modify: `.env.example`
- Test: `tests/unit/ai-fallback.test.ts`
- Test: `tests/unit/task-runner.test.ts`
- Test: `tests/integration/grading-crash-replay.test.ts`

**Interfaces:**
- `generateWithFallback<T>({ primary, fallback, previousAttempts }): Promise<T>`；按剩余预算调用，抛出含 `attemptsUsed`、`retryable` 的模型错误。
- `generateGradingCandidate(prompt, options?: { previousAttempts?: number })` 与 `gradeEssay(input, dependencies?, options?)` 传递已消耗预算。
- `TaskStore.requeue(taskId, userId, { attemptCount, retryAt, stage }, now)` 保留进度并设置退避；`isTimeoutError(error)` 只识别可恢复超时。

- [x] 写主失败→回退成功、双失败、非 5xx 不回退、70s 慢响应恢复、总调用≤3、退避 30s/90s、退避前空操作、终态才 `failReport` 的失败测试。
- [x] 运行 `npm test -- tests/unit/ai-fallback.test.ts tests/unit/task-runner.test.ts`，确认因接口和行为未实现而失败。
- [x] 在 `ai.ts` 实现 100s 可配置超时、OpenAI 主备调用、模型/耗时日志及预算错误；答疑复用主备，分析使用同一评分超时配置。
- [x] 在 runner/store 实现超时重排与终态失败分离；报告失败移到终态分支，沿用 `source_task_id` 幂等读回。
- [x] 前端识别退避阶段并等待，不快速空转、不显示失败态；补充环境变量示例。
- [ ] 重跑上述测试及 `tests/integration/grading-crash-replay.test.ts`，确认通过；真实 Supabase 不可用要明确记为外部阻断。（离线 331 项已通过；真实 Supabase 集成留待 E06 环境恢复）

### Task 2: E03 确定性考纲事实与严格拒答

**Files:**
- Create: `src/lib/knowledge/syllabus-facts.ts`
- Modify: `src/lib/knowledge/retrieval.ts`
- Modify: `src/lib/qa/service.ts`
- Modify: `src/lib/qa/prompt.ts`
- Modify: `src/lib/chat/schema.ts`
- Modify: `src/lib/chat/coordinator.ts`
- Modify: `src/app/api/chat/route.ts`
- Test: `tests/unit/syllabus-facts.test.ts`
- Test: `tests/unit/qa-service.test.ts`
- Test: `tests/unit/chat-coordinator.test.ts`

**Interfaces:**
- `getSyllabusFactAnswer(question, chunks): { claims: QaResult['claims'] } | null` 只处理可确定的分值、名称、数量、页码和分档描述。
- `isSyllabusQuestion(question): boolean` 提供考纲关键词兜底；意图新增 `syllabus_fact`，意图模型失败降级为 `qa` 候选，事实服务仍会确定性拦截。

- [x] 固定 20 条 Paper 1/2 全 criterion、总分、页码、SL/HL 用例及本次 Paper 2 C 错误用例；断言生成函数未调用且答案有页码。
- [x] 写检索为空、检索抛错、部分出处缺失全部拒答，以及通用写作建议仍可无检索回答的失败测试。
- [x] 从锁定 rubric 生成事实与引用；检索纳入 `official_rubric`，缺失所需出处时拒答。
- [x] 非事实考纲问题先检索再生成；prompt 明确考纲无资料不得凭训练知识回答。
- [x] 接入意图与关键词降级，重跑相关 unit/security 测试，确保注入与范文拒答不回归。

### Task 3: E04 知识库健康自检与开发态提示

**Files:**
- Create: `scripts/knowledge-health.ts`
- Create: `src/lib/knowledge/health.ts`
- Modify: `src/lib/knowledge/retrieval.ts`
- Modify: `src/app/page.tsx`
- Modify: `package.json`
- Test: `tests/unit/knowledge-health.test.ts`
- Test: `tests/integration/retrieval.test.ts`

**Interfaces:**
- `summarizeKnowledgeHealth(sources): { status: 'empty' | 'degraded' | 'healthy'; ... }` 输出 source/kind chunk 数和 embedding 覆盖率。
- `npm run knowledge:health` 额外执行固定查询并输出 Top-6 `id/kind/similarity/page`，不输出资料全文。

- [x] 写空库、半导入、正常三种摘要测试，以及空结果日志不含长评分查询原文的测试。
- [x] 实现自检脚本和 `knowledge:health`，数据库或 embedding 配置错误时给出中文配置指引并非零退出。
- [x] 检索空结果记录安全查询标签与阈值；开发首页空库显示显式提示，生产不增加该查询。
- [x] 重跑健康摘要、检索与首页相关测试；环境可用时实际执行一次健康脚本并存档结果。（实测 degraded：4 chunks、75% embedding、Top-6 为空）

### Task 4: E05 中文错误与状态映射

**Files:**
- Create: `src/lib/ui-errors.ts`
- Modify: `src/lib/tasks/runner.ts`
- Modify: `src/components/chat/task-status.tsx`
- Modify: `src/lib/chat/coordinator.ts`
- Test: `tests/unit/ui-errors.test.ts`
- Test: `tests/e2e/chat-recovery.spec.ts`

**Interfaces:**
- `toUserErrorMessage(error, context): string` 将超时、网络、模型、校验及未知错误映射为中文下一步指引。
- `taskStageLabel(stage): string` 覆盖 `report_pending`、`auto_retry` 和未知内部标识，未知值不原样展示。

- [x] 写 `AbortError`、英文 timeout/5xx/fetch、校验错误、内部 stage 和未知异常测试，断言无英文异常或内部标识泄漏。
- [x] 实现统一映射并替换任务卡、runner、确认操作的原始错误展示；服务端保留上下文日志。
- [x] 搜索用户可见英文异常残留并只修改本次错误/状态范围内的文案。
- [x] 重跑错误映射、任务与聊天恢复测试。

### Task 5: E06 回归链路、真实验收与报告

**Files:**
- Modify: `scripts/acceptance.ts`
- Create: `tests/fixtures/syllabus-facts.ts`
- Modify: `tests/e2e/chat-recovery.spec.ts`
- Modify: `tests/e2e/qa-flow.spec.ts`
- Create: `docs/acceptance/`（仅真实运行后写结果）

**Interfaces:**
- 真实验收默认执行 20 次批改，成功≥19 才通过；考纲 20 问逐条校验答案与页码，报告记录实际执行数和失败原因，不把 mock 当真实验收。

- [x] 增加“失败→自动退避→成功且不重复建稿/报告”和“考纲问→确定性答案→可见页码出处”Playwright 链路。（已加入；本地 Supabase/Docker 阻断实际执行）
- [x] 扩展 `acceptance:live` 为 20 次真实批改、考纲 20 问及既有安全/分析检查；只有实际全部完成才写通过报告。
- [x] 运行 `npm run verify`；若本地 Supabase 未启动，先使用项目现有工具链恢复，再原样重跑，不跳过失败测试。（已运行；Docker 恢复失败，集成阶段外部阻断；离线 417 项和 build 通过）
- [x] 运行 `npm run acceptance:live`；真实密钥、模型或数据库阻断时明确记录 BLOCKED，不生成虚假通过结论。（实际 15/20，报告 status=failed）
- [x] 检查测试产物与工作区新增文件，只保留用户要求的计划、实现、测试和真实验收报告。
