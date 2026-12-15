# 邮箱密码注册与登录实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 本任务由主会话内联执行，不使用子代理。

**Goal:** 用自建 JSON API 外观交付邮箱密码注册、邮箱验证、登录、找回与重设密码，彻底停用 magic link，并保留 Supabase Auth 的密码和会话安全边界。

**Architecture:** Next.js Route Handler 接收经 Zod 校验的 JSON，复用 Supabase SSR 客户端写会话 Cookie。共享认证工具统一输入、错误响应、站内回跳和 IP／邮箱限流；邮件回调只处理 signup／recovery，并以短期 HttpOnly recovery 标记限制重设密码。客户端只调用同源 API，不持久化密码。

**Tech Stack:** Next.js 16 Route Handlers、React 19、Supabase Auth／SSR、Zod 4、Vitest、Playwright、TypeScript。

## Global Constraints

- 密码长度 10–72 个 Unicode 字符；邮箱规范化后最长 254 个字符，请求体最大 16 KiB。
- 密码不得写入日志、数据库、URL、localStorage 或 sessionStorage；失败保留邮箱、清空密码。
- `next` 仅接受单个 `/` 开头且不以 `//` 开头的站内路径，默认 `/chat`。
- 注册、重发验证和找回均使用同一受理文案，避免账号枚举。
- 不使用 service role 绕过登录或邮箱验证；service role 仅用于现有限流 RPC 与条款记录。
- `AUTH_BYPASS` 行为不变；项目不是 Git 仓库，不执行分支、提交或 worktree 操作。
- 生产 SMTP、Site URL、真实邮件链路若环境不可用，必须标为未验证。

## 文件结构

- 新建 `src/lib/auth/auth-contract.ts`：Zod 输入、稳定错误码、安全回跳、JSON 请求校验。
- 新建 `src/lib/auth/auth-route.ts`：可信回调地址、IP／规范化邮箱 HMAC 双维度限流、Supabase 错误映射。
- 新建 `src/app/api/auth/{register,login,resend-verification,recovery,password}/route.ts`：单一职责的五个 POST 接口。
- 新建 `src/components/reset-password-panel.tsx`、`src/app/reset-password/page.tsx`：重设密码页面。
- 修改 `src/components/auth-panel.tsx`、`src/app/auth/confirm/route.ts`、`src/app/login/page.tsx`、`src/app/marketing.css`：三种认证视图及 recovery 页面。
- 新建 `tests/unit/auth-contract.test.ts`、`tests/security/auth-password-api.test.ts`、`tests/security/auth-confirm.test.ts`。
- 修改 `tests/e2e/{helpers,auth,marketing-auth,chat-history}.spec.ts` 及 `supabase/config.toml`。

---

### Task 1: 输入、错误与安全回跳契约

**Files:**
- Create: `src/lib/auth/auth-contract.ts`
- Test: `tests/unit/auth-contract.test.ts`

**Interfaces:**
- Produces: `parseAuthInput(kind, request)`、`safeNext(value)`、`authError(code, status?, retryAfter?)`、`EMAIL_ACCEPTED_MESSAGE`。
- `parseAuthInput` 返回 `{ email, password?, consent?, next }`；不合法时抛 `AuthInputError`，路由统一转成 `INVALID_INPUT`。

- [ ] **Step 1: 写失败测试**
  覆盖：非 JSON、非法 JSON、超过 16 KiB、无效邮箱、9／73 字符密码、合法 10／72 字符密码、注册条款版本、`//evil.com`、`https://evil.com`、`/\evil.com` 等回跳，以及 `/chat?new=1` 原样保留。
- [ ] **Step 2: 运行并确认失败**
  Run: `npm test -- tests/unit/auth-contract.test.ts`
  Expected: FAIL，模块尚不存在。
- [ ] **Step 3: 最小实现**
  用 `z.string().trim().toLowerCase().email().max(254)`、`z.string().min(10).max(72)` 和 `CURRENT_TERMS_VERSION` 定义 schema；`safeNext` 额外拒绝反斜杠与控制字符。`request.json()` 前先检查 Content-Type 与 Content-Length，并捕获解析错误。
- [ ] **Step 4: 运行并确认通过**
  Run: `npm test -- tests/unit/auth-contract.test.ts`
  Expected: 全部 PASS。

### Task 2: 五个密码认证 API 与双维度限流

**Files:**
- Create: `src/lib/auth/auth-route.ts`
- Create: `src/app/api/auth/register/route.ts`
- Create: `src/app/api/auth/login/route.ts`
- Create: `src/app/api/auth/resend-verification/route.ts`
- Create: `src/app/api/auth/recovery/route.ts`
- Create: `src/app/api/auth/password/route.ts`
- Test: `tests/security/auth-password-api.test.ts`

**Interfaces:**
- Consumes: Task 1 的契约、`createSupabaseServerClient()`、`createSupabaseAdminClient()`、`checkApiRateLimit()`。
- Produces: `POST(request: NextRequest): Promise<Response>`；错误 JSON 为 `{ code, message }`。
- Recovery 回调设置 `lexora_recovery=1`（HttpOnly、SameSite=Lax、生产 Secure、10 分钟）；密码接口要求有效 `getUser()` 与该 Cookie，成功立即删除。

- [ ] **Step 1: 写失败接口测试**
  Mock Supabase 与限流，逐接口断言：
  - register 调用 `signUp({ email, password, options: { emailRedirectTo } })`，回调含 consent 与安全 next；成功不返回 user／session／identity 数据。
  - login 调用 `signInWithPassword`，成功返回 `{ ok: true, next }`；`invalid_credentials`、`email_not_confirmed`、429、网络异常分别映射稳定错误。
  - resend 调用 `resend({ type: 'signup' })`；recovery 调用 `resetPasswordForEmail`；二者使用同一 `EMAIL_ACCEPTED_MESSAGE`。
  - password 无会话或无 recovery Cookie 返回 `RECOVERY_REQUIRED`；合法 recovery 会话才调用 `updateUser({ password })`。
  - IP 使用可信代理首跳；邮箱以服务密钥 HMAC-SHA256 摘要作为第二身份，分别限流，禁止把邮箱或密码传给限流 RPC／日志。
- [ ] **Step 2: 运行并确认失败**
  Run: `npm test -- tests/security/auth-password-api.test.ts`
  Expected: FAIL，路由尚不存在。
- [ ] **Step 3: 实现共享路由工具和五个接口**
  邮件回调 origin 仅取 `NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin`，不接受表单 origin。邮箱限流采用 `createHmac('sha256', serviceRoleKey).update(normalizedEmail).digest('hex')`，路由分别使用真实路径与 `${path}:email`，窗口 15 分钟。Supabase `over_email_send_rate_limit`／429 映射 `RATE_LIMITED`，其余登录失败默认 `INVALID_CREDENTIALS`，服务异常 `AUTH_UNAVAILABLE`。
  邮件发送错误不得枚举账号：已知的“用户不存在／已确认”走统一受理结果；网络、配置与服务商故障返回 `AUTH_UNAVAILABLE`。
- [ ] **Step 4: 运行并确认通过**
  Run: `npm test -- tests/security/auth-password-api.test.ts tests/unit/auth-contract.test.ts`
  Expected: 全部 PASS。

### Task 3: 邮件回调与 recovery 会话边界

**Files:**
- Modify: `src/app/auth/confirm/route.ts`
- Modify: `src/app/login/page.tsx`
- Test: `tests/security/auth-confirm.test.ts`

**Interfaces:**
- Consumes: `verifyOtp({ token_hash, type: 'signup' | 'recovery' })`、`recordConsent()`、`safeNext()`。
- Produces: signup 验证后跳转安全 next；recovery 验证后设置短期 Cookie 并跳转 `/reset-password?next=...`。

- [ ] **Step 1: 写失败测试**
  断言 magiclink／invite／缺失 token 均进入 `/login?auth=invalid`，且不调用 `verifyOtp`；signup 只在 `consent === CURRENT_TERMS_VERSION` 时记录条款，记录失败仍跳安全 next；recovery 不记录条款、不回跳业务页，只进入重设页并写 HttpOnly Cookie。
- [ ] **Step 2: 运行并确认失败**
  Run: `npm test -- tests/security/auth-confirm.test.ts`
  Expected: FAIL，当前实现只接受 magiclink。
- [ ] **Step 3: 修改回调与失效文案**
  白名单 `type === 'signup' || type === 'recovery'`，验证失败统一失效跳转；用 `NextResponse.redirect` 返回响应并在 recovery 分支写 Cookie。登录页将失效文案改为“验证链接无效或已过期，请使用邮箱和密码登录，或重新发送邮件。”
- [ ] **Step 4: 运行并确认通过**
  Run: `npm test -- tests/security/auth-confirm.test.ts tests/security/auth-password-api.test.ts`
  Expected: 全部 PASS。

### Task 4: 登录、注册、找回和重设密码 UI

**Files:**
- Modify: `src/components/auth-panel.tsx`
- Modify: `src/app/marketing.css`
- Create: `src/components/reset-password-panel.tsx`
- Create: `src/app/reset-password/page.tsx`
- Test: `tests/e2e/marketing-auth.spec.ts`
- Test: `tests/e2e/auth.spec.ts`

**Interfaces:**
- Consumes: 同源 `/api/auth/*` JSON API；响应 `{ ok, next?, message?, code? }`。
- Produces: `AuthPanel` 的 login／register／recovery 三视图和独立 reset 表单。

- [ ] **Step 1: 先改浏览器测试为预期行为**
  通过 `page.route('**/api/auth/**')` 模拟成功和失败，断言登录请求体不含 next 以外的敏感元数据、注册需确认密码和条款、未验证时显示重发按钮、找回统一受理、密码错误后密码框清空且邮箱保留；`/reset-password` 校验两次输入并提交新密码。
- [ ] **Step 2: 运行并确认失败**
  Run: `npx playwright test tests/e2e/marketing-auth.spec.ts --project=desktop`
  Expected: FAIL，仍显示“发送登录链接”。
- [ ] **Step 3: 实现客户端视图**
  `fetch` 使用 `headers: { 'Content-Type': 'application/json' }`、JSON body、`cache: 'no-store'`；`pending` 禁用提交。只在内存 state 保存密码，成功用 `window.location.assign(data.next)`；错误时 `setPassword('')`、`setConfirmPassword('')`。邮件状态使用 `role="status"`，错误使用 `role="alert"`。保留现有卡片、宋体标题、浅色页脚与移动端布局，新增视图切换、辅助按钮和 password 输入样式。
- [ ] **Step 4: 运行可运行的浏览器测试**
  Run: `npx playwright test tests/e2e/marketing-auth.spec.ts --project=desktop`
  Expected: 全部 PASS；真实邮件用例在无 Supabase 时单独记录未验证。

### Task 5: 配置、测试迁移与完整回归

**Files:**
- Modify: `supabase/config.toml`
- Modify: `tests/e2e/helpers.ts`
- Modify: `tests/e2e/auth.spec.ts`
- Modify: `tests/e2e/chat-history.spec.ts`
- Modify: `tests/e2e/billing-flow.spec.ts`（仅手工建号处）

**Interfaces:**
- `createStudent()` 返回 `{ id, email, password }`；密码为管理员创建的 24 位以上随机高强度测试密码。
- `login(page, email, password)` 通过真实 UI／密码 API 登录；旧第三参缺省调用一次性全部改为显式传 `student.password`，不允许默认测试密码掩盖迁移遗漏。

- [ ] **Step 1: 修改测试与配置**
  设置 `auth.email.enable_confirmations = true`。`createStudent` 使用 `crypto.randomUUID()` 组合随机密码并 `email_confirm: true`；`login` 填邮箱和密码、点击“登录”、等待进入产品。auth spec 改测密码登录／退出、signup 回调条款、recovery 重设及 magic link 拒绝；chat-history 深链改用密码登录后访问原目标。
- [ ] **Step 2: 静态回归**
  Run: `npm test -- tests/unit tests/security`
  Run: `npm run typecheck`
  Run: `npm run lint`
  Run: `npx playwright test --list`
  Expected: 测试通过；TypeScript 无错误；ESLint 无新增错误；Playwright 能枚举全部用例。
- [ ] **Step 3: 生产构建**
  Run: `npm run build`
  Expected: Next.js 构建成功，五个 API 与 `/reset-password` 被正确收集。
- [ ] **Step 4: 可用环境验收**
  在 `127.0.0.1:7101` 走查桌面及 390px：登录／注册／找回切换、错误清空密码、无横向滚动、页脚与卡片布局。若 Supabase 可用，再验收未验证不可登录、signup 邮件后登录、recovery 设置密码及旧 magic link 拒绝；不可用则明确记录阻塞，不宣称真实邮件链路通过。
- [ ] **Step 5: 全量相关浏览器回归**
  Run: `npx playwright test tests/e2e/auth.spec.ts tests/e2e/marketing-auth.spec.ts --project=desktop`
  Expected: 可运行的用例全部 PASS；环境性失败逐项给出真实原因。
