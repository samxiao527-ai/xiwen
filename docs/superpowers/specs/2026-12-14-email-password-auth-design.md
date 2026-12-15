# 邮箱密码注册与登录设计

## 目标

用自建 JSON API 外观替代现有 magic link 登录。Supabase Auth 继续负责密码哈希、邮件验证、恢复令牌和会话 Cookie，不自建密码或会话数据库。

- 注册必须设置密码并完成邮箱验证。
- 登录使用邮箱和密码，未验证邮箱不能进入产品。
- 完全停用 magic link 登录；旧链接进入失效提示。
- 既有 magic link 用户可通过 recovery 邮件首次设置密码。

## 接口

所有接口只接受 JSON，校验 `Content-Type`、输入长度和站内回跳路径，不记录密码或完整邮件令牌。错误响应使用稳定的机器可读 `code` 与可展示的中文 `message`，不泄露账号是否存在。

### `POST /api/auth/register`

输入：邮箱、10–72 位密码、当前条款版本、可选站内 `next`。

调用 `signUp`，验证回调地址只由服务端根据可信站点 origin 生成。无论邮箱是否已注册，只要请求被受理就返回统一的“验证邮件已发送”结果。配置或服务商故障返回可重试错误。

### `POST /api/auth/login`

输入：邮箱、密码、可选站内 `next`。

调用 `signInWithPassword`。成功时由 Supabase SSR 写入会话 Cookie，并返回净化后的 `next`。错误码至少区分 `INVALID_CREDENTIALS`、`EMAIL_NOT_CONFIRMED`、`RATE_LIMITED`、`INVALID_INPUT` 和 `AUTH_UNAVAILABLE`。密码错误使用统一凭据错误；只有密码正确但邮箱未验证时才提示验证状态。

### `POST /api/auth/resend-verification`

输入：邮箱、可选站内 `next` 和条款版本。调用 Supabase `resend` 的 `signup` 类型，统一返回受理结果。

### `POST /api/auth/recovery`

输入：邮箱、可选站内 `next`。调用 `resetPasswordForEmail`，统一返回受理结果，用于忘记密码和既有用户首次设置密码。

### `POST /api/auth/password`

仅允许有效 recovery 会话调用。输入 10–72 位新密码，调用 `updateUser`。成功后返回默认或净化后的站内回跳地址；无有效会话返回 `RECOVERY_REQUIRED`。

## 邮件回调

`GET /auth/confirm` 只接受 `signup` 和 `recovery` 两种 `token_hash` 类型：

- `signup`：`verifyOtp` 成功后记录当前条款版本，并跳转到净化后的 `next`。条款落库失败不阻断登录，现有 ConsentGate 会补充征得同意。
- `recovery`：`verifyOtp` 成功后进入 `/reset-password`，只携带净化后的 `next`。
- 其他类型（包括 `magiclink`）、无效或过期令牌统一进入登录页的失效状态。

不在回调 URL 中传递密码。生产环境必须开启 Email Confirmations、配置 SMTP 和正确的 Site URL；本地 `supabase/config.toml` 同步开启。

## 页面与交互

`AuthPanel` 改为登录、注册和找回密码三种视图，保留现有轻卡片与学术阅读感：

- 登录：邮箱、密码、登录按钮、忘记密码／首次设置密码入口。
- 注册：邮箱、密码、确认密码、条款勾选、注册按钮。前端只反馈格式和匹配状态，真实密码规则由 API 再校验。
- 找回：邮箱和发送按钮，统一显示邮件受理结果。
- 未验证登录失败时提供重新发送验证邮件操作。
- 新增 `/reset-password`：新密码、确认密码、提交后进入安全回跳页面。

提交期间禁用重复操作。网络或认证失败保留邮箱并清空密码；密码不写 localStorage、sessionStorage、URL 或日志。注册和找回成功状态不暴露账号存在性。

## 兼容与迁移

- 本地 Supabase 设置 `auth.email.enable_confirmations = true`。
- E2E 测试用户由管理员创建随机密码并标记邮箱已验证；测试登录改用密码，不再生成 magic link。
- 本地 `AUTH_BYPASS` 仅用于开发，不经过新密码 API，行为保持不变。
- 现有作文、报告、权益和 RLS 用户 ID 不变，不迁移业务数据。

## 安全与限流

- 复用项目现有 API 限流能力，对注册、登录、重发验证和找回分别限制 IP 与邮箱维度的请求频率；成功登录不记录密码。
- 邮件相关接口统一响应，避免账号枚举。
- 所有 `next` 仅允许以单个 `/` 开头的站内路径。
- 使用 Supabase 服务端客户端维护 Cookie，不使用 service role 绕过登录或邮箱验证。
- 旧 magic link 明确拒绝，不自动转换成密码会话。

## 验证

- 单元／接口测试：输入校验、错误码、账号枚举保护、回跳净化、回调类型、条款记录与 recovery 会话边界。
- 浏览器测试：登录／注册切换、密码校验、条款、提交状态、验证提示、找回与设置密码表单。
- 真实 Supabase：注册后未验证不可登录，验证后可登录；recovery 可设置密码并登录；旧 magic link 失效。
- 回归：`npm run typecheck`、`npm run lint`、单元与安全测试、生产构建、可用环境下的 Playwright。

## 不做

- 不自建密码哈希、邮件令牌或会话数据库。
- 不增加第三方 OAuth、MFA、验证码或密码强度评分。
- 不修改作文、报告、对话、计费和权益业务逻辑。
