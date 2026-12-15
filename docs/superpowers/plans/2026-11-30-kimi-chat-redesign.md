# Kimi 风格聊天界面改造 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将当前析文聊天页改造为用户指定的 Kimi 风格，同时保留现有聊天、上传和历史功能。

**Architecture:** 以 `src/app/tokens.css` 作为唯一视觉来源，聊天组件消费共享 UI 原语；服务端继续提供用户与数据，客户端组件只处理导航选中、头像菜单、附件弹层和局部交互。

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4 CSS-first, Playwright, Vitest。

**Spec:** `docs/superpowers/specs/2026-11-30-kimi-chat-redesign.md`

## Global Constraints

- 不新增依赖，不修改 API、数据库、上传或聊天业务逻辑。
- 页面背景 `#F7F8FA`，表面 `#FFFFFF`，边框 `#E8EAED`。
- 正文 15px/1.7，辅助 13px，标题 16px/600；全站字体栈集中在 token。
- 只允许 `0 1px 2px rgb(0 0 0 / 4%)` 阴影；动效 150ms ease。
- 消息与输入内容轴均为 760px；侧栏 260px，收起 48px；顶栏 56px。

## Review Focus

- 390px 宽度下侧栏抽屉、消息、输入卡片和头像菜单不得横向溢出，由移动 e2e 覆盖。
- 头像菜单和附件弹层必须可键盘关闭并恢复焦点，由交互 e2e 覆盖。
- 空态只能保留一个引导区和 3 个示例，由空态 e2e 覆盖。
- 上传、发送、历史切换与附件标签不能因为 DOM 重排失效，由既有 chat-composer/chat-ux-fixes 用例覆盖。
- 非聊天页面仍消费旧语义变量，token 重命名不得造成构建或样式回归，由生产构建和抽样页面检查覆盖。

---

### Task 1: Tokens 与共享 UI 原语

**Files:**
- Create: `src/app/tokens.css`
- Create: `src/components/ui/chat-primitives.tsx`
- Modify: `src/app/globals.css`
- Test: `tests/e2e/chat-kimi-ui.spec.ts`

**Interfaces:**
- Produces: `ChatAvatar()`, `ExamplePrompt({ children, onClick })`, `ComposerTooltip({ label })`, `UserBubble({ children })`。
- Produces: token `--color-canvas`, `--color-surface`, `--color-text`, `--color-text-secondary`, `--color-text-muted`, `--color-border`, `--color-brand`, `--radius-card`, `--radius-control`, `--radius-input`, `--shadow-card`, `--chat-content-width`。

- [ ] 写 e2e：根背景为 `#F7F8FA`、body 字体为 15px/1.7、顶栏 56px、消息轴 760px。
- [ ] 运行该 e2e，确认因 token/布局未实现而失败。
- [ ] 创建 `tokens.css` 并让 `globals.css` 引入；新增共享原语。
- [ ] 重跑 e2e 至通过。

### Task 2: 顶栏与用户菜单

**Files:**
- Create: `src/components/ui/user-menu.tsx`
- Modify: `src/components/site-header.tsx`
- Modify: `src/app/layout.tsx`
- Test: `tests/e2e/chat-kimi-ui.spec.ts`
- Test: `tests/e2e/shell.spec.ts`

**Interfaces:**
- 顶栏不渲染独立功能导航；`/ask` 与 `/sample-report` 仅保留路由兼容。
- `UserMenu({ email, signOutAction })` 渲染 32px 头像按钮、邮箱和退出表单。

- [ ] 写 e2e：顶栏和页脚均无“作文批改 / 继续答疑 / 样例报告”入口；邮箱默认不可见；点击头像出现邮箱与退出，Escape 关闭。
- [ ] 运行确认失败。
- [ ] 实现 56px 顶栏、头像菜单与焦点样式。
- [ ] 重跑至通过。

### Task 3: 侧栏、消息流与空态

**Files:**
- Modify: `src/components/chat/chat-workspace.tsx`
- Modify: `src/components/chat/conversation-sidebar.tsx`
- Modify: `src/components/chat/message-list.tsx`
- Modify: `src/app/globals.css`
- Test: `tests/e2e/chat-kimi-ui.spec.ts`

**Interfaces:**
- `ConversationSummary` 增加 `preview?: string`。
- `ConversationSidebar` 增加 `onToggle`, `activePreview`；始终渲染， collapsed 时为 48px 图标栏。
- `MessageList` 使用 `ChatAvatar` 与 `UserBubble`。

- [ ] 写 e2e：侧栏 260/48、列表白底 10px、选中 3px 竖条；AI 24px 圆头像、用户气泡 `#F0F1F3`；空态仅 3 个示例。
- [ ] 运行确认失败。
- [ ] 实现侧栏、消息、空态和响应式规则。
- [ ] 重跑至通过，并跑既有聊天用例确认行为不回退。

### Task 4: 输入卡片与附件/快捷键提示

**Files:**
- Modify: `src/components/chat/chat-composer.tsx`
- Modify: `src/components/ui/button.tsx`
- Modify: `src/app/globals.css`
- Test: `tests/e2e/chat-kimi-ui.spec.ts`
- Test: `tests/e2e/chat-composer.spec.ts`

**Interfaces:**
- `ChatComposer` 保持 `ChatComposerRef.addFiles(fileList)` 和 `onSend(text, attachments)` 签名。
- 新增本地状态：附件弹层开关；不改变上传流程。

- [ ] 写 e2e：占位符只有“输入问题，或粘贴作文、段落”；无底部重复说明；附件弹层含格式与拖拽说明；快捷键 tooltip 可见；发送按钮禁用灰/可用品牌蓝。
- [ ] 运行确认失败。
- [ ] 实现输入卡片、弹层、tooltip 与发送按钮。
- [ ] 重跑新用例和既有上传用例。

### Task 5: 浏览器验收与交付检查

**Files:**
- Modify only if verification exposes in-scope defects.

- [ ] 运行 `npm run lint && npm run typecheck && npm test && npm run build`。
- [ ] 运行新增 `chat-kimi-ui.spec.ts`、既有 `chat-composer.spec.ts` 与 `chat-ux-fixes.spec.ts`。
- [ ] 用内置浏览器检查 1280px 与 390px：空态、历史会话、消息、附件弹层、头像菜单、无横向滚动。
- [ ] 清理测试产物，汇报未通过的全量既有问题。