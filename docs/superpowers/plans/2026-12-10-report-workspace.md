# Report Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在完整报告与公开样例页交付可双向定位的双栏作文批改工作区，同时保持对话内嵌报告、授权与既有数据契约兼容。

**Architecture:** `ReportView` 作为变体分发入口，默认保留现有纵向组件；完整页显式使用客户端工作区。纯函数把 `GradingReport + GradingInput + responseIndex` 映射为证据、建议、正文段落和定位目标，React 只负责交互、焦点与滚动。打印使用独立静态全量视图，不复制屏幕标签状态。

**Tech Stack:** Next.js 16、React 19、TypeScript、Zod、原生 CSS/dialog、Vitest、Playwright；不增加依赖。

**Spec:** `docs/superpowers/specs/2026-12-10-report-workspace-design.md`

## Global Constraints

- 不修改数据库、AI 输出结构、评分规则、报告授权、付费解锁或所有权规则。
- 不生成改写句、预计提分、虚构批注或固定反馈计数。
- 对话内嵌报告默认仍用纵向变体；所有工作区样式以 `.report-workspace` 为作用域。
- 证据只做原句精确匹配，失败退化为段落定位；段号无效或原文缺失时只展示反馈。
- 所有主要移动点击目标至少 44×44 CSS 像素，支持键盘、焦点返回与 `prefers-reduced-motion`。
- 顶部只保留讨论与导出；总评、建议计数和下一步均跟随当前应答。应答切换放在双栏上方共享工具区，使原文缺失及移动反馈视图下仍可操作。
- 当前目录不是 Git 仓库，本计划不包含提交步骤。

## Review Focus

- HL 报告的建议只归属于其原始 `responseIndex`，当前应答无建议时不得借用另一应答的问题或下一步。
- 重复或重叠证据不得重复输出正文；多个标记共存时精确高亮仍定位第一处匹配。
- 隐藏移动面板后执行定位必须等视图切换渲染完成，再滚动并聚焦目标。
- 旧数据 `input` 缺字段或类型不符时必须 `safeParse` 降级为 `null`，不能使完整报告失败。
- 屏幕只显示当前应答，但打印必须包含全部应答、全部原文、建议与引用，且不出现交互控件。

---

### Task 1: 作文输入读取与锚点模型

**Files:**
- Create: `src/lib/grading/report-workspace.ts`
- Modify: `src/lib/grading/report-detail.ts`
- Create: `tests/unit/report-workspace.test.ts`
- Modify: `tests/integration/paid-reports.test.ts`

**Interfaces:**
- `getResponseContent(input: GradingInput | null, responseIndex: number): string | null`
- `buildWorkspaceResponse(report: GradingReport, input: GradingInput | null, responseIndex: number): WorkspaceResponse`
- `WorkspaceResponse` 提供当前 `response`、有序 `paragraphs`、`evidence`、`suggestions`；每个锚点含稳定 `id`、原始 `itemIndex`、`kind`、`responseIndex` 和可空 `target`。
- 证据 ID 使用 `evidence:<responseIndex>:<criterion>:<criterionIndex>`，建议 ID 使用 `suggestion:<responseIndex>:<globalSuggestionIndex>`。
- `target` 为 `{ paragraph, start, end } | null`；精确匹配的 `start/end` 为字符偏移，段落降级时两者均为 `null`。
- `ReportDetail.gradingInput: GradingInput | null`。

- [ ] 先写 Paper 1 SL、HL、Paper 2 提取，稳定唯一 ID、同段排序、重复证据第一处、原句失配、段号越界、空输入、当前应答计数/首条建议及样例逐字命中的失败测试。
- [ ] 运行 `npx vitest run tests/unit/report-workspace.test.ts`，确认因模块不存在而失败。
- [ ] 实现纯函数：复用 `splitEssayParagraphs`，证据按段号和原顺序排列，建议保持服务端原顺序；段内标记按维度与建议原始顺序排列，不依赖浏览器 API。
- [ ] 在既有详情查询的 `essay_revisions` 选择项中加入 `input`，用 `gradingInputSchema.safeParse` 标准化；仅 complete 报告返回解析成功的输入，其余情况为 `null`，保留现有查询授权条件。
- [ ] 扩展已授权报告 API 集成断言，确认合法输入被返回且既有未授权/未付费测试不变。
- [ ] 运行上述 Vitest 文件与 `npm run typecheck`，确认通过。

### Task 2: 共用入口、原文与反馈工作区

**Files:**
- Modify: `src/components/report-view.tsx`
- Create: `src/components/longitudinal-report-view.tsx`
- Create: `src/components/revision-history.tsx`
- Create: `src/components/report-workspace/report-workspace.tsx`
- Create: `src/components/report-workspace/essay-panel.tsx`
- Create: `src/components/report-workspace/feedback-panel.tsx`
- Modify: `src/app/reports/[id]/page.tsx`
- Modify: `src/app/sample-report/page.tsx`

**Interfaces:**
- `ReportView` 新增可选 `variant?: 'longitudinal' | 'workspace'` 与 `gradingInput?: GradingInput | null`，默认 `longitudinal`。
- 工作区接收 Task 1 的 `WorkspaceResponse`；原文标记与定位按钮通过 `onAnchorActivate(anchor, destination)` 使用同一锚点 ID。
- `RevisionHistory` 接收 `reportId/history/totalScore`，保持原有每稿分数、差值和报告链接。

- [ ] 把当前纵向实现原样移到 `LongitudinalReportView`，由 `ReportView` 分发；抽出修改轨迹但保持原 DOM 类名与默认行为。
- [ ] 实现工作区顶部标题、卷别/级别/考纲、返回、讨论、导出与样例登录入口；完整页移除重复顶部修改入口。
- [ ] 实现原文面板：Paper 1 引导题和折叠原文、Paper 2 题目和作品、稳定段号、精确/段落标记；无输入显示“原文暂不可用”。
- [ ] 实现反馈面板：有语义的三个标签、总评分数和四项标准、当前应答教练问题与 `nextTime`、按段排序证据、引用抽屉、建议原段与 `action`、真实空状态。
- [ ] 实现选中/取消、标签清理、应答同步、双侧滚动与焦点、移动视图切换及底部下一步；sample 或无当前应答建议时隐藏下一步。
- [ ] 两个完整页面显式传 `variant="workspace"` 和作文输入；对话组件不传新 props，继续纵向展示。
- [ ] 运行 `npm run typecheck` 和现有相关 Vitest，确认组件契约正确。

### Task 3: 样例原文与响应式/打印样式

**Files:**
- Modify: `src/lib/sample-report.ts`
- Create: `src/app/report-workspace.css`
- Modify: `src/app/reports/[id]/print.css`
- Create: `src/components/report-workspace/report-print-content.tsx`
- Modify: `tests/e2e/full-journey.spec.ts`
- Modify: `tests/e2e/report-mobile.spec.ts`

**Interfaces:**
- 导出 `sampleGradingInput: GradingInput`，供样例页及纯函数测试使用。
- 打印静态组件只接收 `report/input/title`，输出所有应答，不读取工作区状态。

- [ ] 为样例补充明确虚构的 Paper 1 SL 输入，保证每条 `essayEvidence.excerpt` 在声明段落逐字出现，建议段号有效。
- [ ] 添加工作区作用域样式：桌面弹性双栏和独立滚动、右栏最小可读宽度、移动“原文/反馈”单栏、44px 目标、非颜色选中提示、清晰焦点、行宽行距及减少动态效果。
- [ ] 添加独立打印内容：每篇原文为独立章节，随后输出所有应答总评、四项评分、证据、建议和引用纯文本；屏幕交互工作区、标签、定位、轨迹和下一步在打印时隐藏，卡片避免跨页。
- [ ] 更新既有端到端用例：从“按建议修改”进入修改流程；移动报告先打开“段落批注”再检查引用。
- [ ] 运行样例相关 Playwright 用例，确认桌面/移动无横向溢出、打印完整且原对话打印规则未改变。

### Task 4: 联动、异常与回归验证

**Files:**
- Create: `tests/e2e/report-workspace.spec.ts`
- Modify: `tests/e2e/helpers.ts`（仅在 HL/无效输入种子确需复用时）

**Interfaces:**
- 使用稳定 `data-anchor-id`、`data-selected`、tab/ tabpanel 语义和可访问按钮名称断言真实用户行为，不测实现私有状态。

- [ ] 先添加公开样例交互测试：正文证据/建议标记打开正确标签并选中卡片，定位原句，重复点击取消，手动标签清除选中，引用关闭后焦点返回。
- [ ] 添加移动测试：默认反馈，定位后切原文，正文标记切回反馈，标签和两侧滚动位置保留，无横向溢出。
- [ ] 添加 HL 私有报告测试：两侧应答同步、计数和下一步准确，切换保留标签、清除选中并回到各自顶部；另覆盖无效旧输入仍显示全部反馈且无定位按钮。
- [ ] 添加键盘与打印断言：标签方向键、定位/出处/导出可操作，全部应答和反馈在打印媒体下可见且交互控件隐藏。
- [ ] 运行 `npx playwright test tests/e2e/report-workspace.spec.ts tests/e2e/report-history.spec.ts tests/e2e/report-mobile.spec.ts tests/e2e/full-journey.spec.ts --project=desktop`，修复本功能导致的问题。
- [ ] 运行 `npm run lint && npm run typecheck && npm test && npm run build`，再运行相关 Playwright 与对话报告回归用例；记录任何因外部环境无法执行的测试。
- [ ] 用浏览器实际检查样例桌面、390px 移动和打印/PDF 场景；检查生成文件，删除验证产生且交付不需要的文件。
