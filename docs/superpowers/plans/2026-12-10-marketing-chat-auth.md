# Marketing, Chat and Authentication Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将截图中的营销官网、现有聊天工作区和 Supabase 邮箱登录整合为一个可部署的 Next.js 站点。

**Architecture:** `/` 始终展示营销首页，`/chat` 承载现有聊天数据加载与工作区，`/login` 承载 magic link 登录。复用现有 Supabase SSR 会话、条款同意和退出路由；受保护路由统一跳转到 `/login`，登录后返回安全的站内 `next` 路径。

**Tech Stack:** Next.js 16 App Router、React 19、Supabase SSR/Auth、Playwright、Vitest、现有 CSS 设计变量。

**Spec:** 用户当前请求与 `app/src/sections/` 中已确认的营销页设计；无单独规格文档。

## Global Constraints

- 保留现有聊天、报告、条款和 Supabase 数据逻辑，不重写后端。
- 首页视觉与 `app/` 截图一致，移动端无横向滚动。
- 不新增认证依赖，不输出或提交密钥，不变更生产域名。
- 登录链接只允许站内 `next`，默认回到 `/chat`。
- 遵循现有测试体系，先失败、再实现、再验证。

## Review Focus

- 未登录访问带查询参数的聊天深链：登录后必须恢复完整路径与查询参数。
- 已登录用户访问首页：仍能看到营销页，而非被强制跳转。
- 非法站外 `next`：不得形成开放重定向。
- 无效或过期 magic link：返回独立登录页并显示可理解的错误。
- 手机导航与登录表单：键盘可用、触摸目标足够大、无横向溢出。

---

### Task 1: 路由和认证行为测试

**Files:**
- Create: `tests/e2e/marketing-auth.spec.ts`
- Modify: `tests/e2e/auth.spec.ts`, `tests/e2e/shell.spec.ts`, `tests/e2e/helpers.ts` 及受路由迁移影响的既有断言

**Interfaces:**
- Consumes: 现有 Playwright `baseURL` 与 Supabase magic link 测试工具。
- Produces: `/`, `/chat`, `/login` 的端到端行为契约。

- [ ] 写测试：首页包含“作文写完了”“下一稿怎么改”“开始批改”，不包含登录表单；CTA 指向 `/chat`。
- [ ] 写测试：未登录 `/chat?new=1` 跳 `/login?auth=required&next=...`，营销首页不跳登录。
- [ ] 写测试：登录页有邮箱、条款勾选和发送按钮；移动端首页和登录页无横向滚动。
- [ ] 运行新测试并确认因新页面/路由不存在而失败。

### Task 2: 营销首页和全站导航

**Files:**
- Create: `src/components/marketing/marketing-home.tsx`, `src/components/marketing/marketing-nav.tsx`, `src/app/marketing.css`
- Modify: `src/app/page.tsx`, `src/app/layout.tsx`, `src/components/site-header.tsx`
- Copy: `app/public/fonts/` 到 `product/public/fonts/`

**Interfaces:**
- Consumes: 现有 `LexoraLogo`、`UserMenu`、法律页面。
- Produces: 与截图一致的营销首页和全站登录/账户入口。

- [ ] 将营销内容迁移为 Next.js 组件，以语义化 CSS 替代原 Vite Tailwind 类。
- [ ] 全站导航提供“批改示例”“产品功能”“登录/进入析文”，登录后保留账户菜单。
- [ ] 页脚保留隐私、条款、退款入口。
- [ ] 运行首页测试并确认通过，检查桌面与手机排版。

### Task 3: 聊天和登录路由迁移

**Files:**
- Create: `src/app/chat/page.tsx`, `src/app/login/page.tsx`
- Modify: `src/lib/supabase/proxy.ts`, `src/app/auth/confirm/route.ts`, `src/components/auth-panel.tsx`, `src/components/chat/chat-workspace.tsx` 及旧站内聊天链接
- Test: `tests/e2e/marketing-auth.spec.ts`, `tests/e2e/auth.spec.ts`

**Interfaces:**
- Consumes: 原 `HomePage` 中的 `loadChatWorkspaceData`、`AuthPanel` 和 `getCurrentUser`。
- Produces: 独立聊天页、独立登录页、安全回跳和兼容旧链接。

- [ ] 将原聊天数据加载和渲染移动到 `/chat`，未登录由 proxy 导向 `/login`。
- [ ] `/login` 已登录时跳安全 `next` 或 `/chat`；magic link 默认回 `/chat`，失败回 `/login`。
- [ ] 更新聊天内新建会话、重新登录、报告返回等链接，保留查询参数。
- [ ] 改进登录表单自动填充、交互后校验、状态播报和网络失败恢复。
- [ ] 运行路由与认证测试并确认通过。

### Task 4: 全量验证和正式部署

**Files:**
- Verify only; remove generated test artifacts not needed by the project.

**Interfaces:**
- Consumes: 完整实现和现有 Vercel 项目 `ib-chinese-ai-tutor`。
- Produces: 可访问的正式版本与验证结果。

- [ ] 运行 `npm run lint && npm run typecheck && npm test && npm run build`。
- [ ] 运行相关 Playwright 测试，再用内置浏览器验证首页 → 登录 → 聊天入口及移动布局。
- [ ] 部署到现有 Vercel 产品项目，确认部署 Ready，并验证线上首页、登录页和受保护聊天路由。
- [ ] 汇报正式 URL、部署状态和无法覆盖的验证项。
