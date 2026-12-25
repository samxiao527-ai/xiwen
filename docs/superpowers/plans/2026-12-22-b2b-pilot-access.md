# 析文 B 端机构白名单实施计划

> 执行方式：使用 Kimi Code 子任务实现、逐项独立审查；无 Git 仓库，因此不初始化 Git、不提交、不建 worktree。以修改前文件清单和任务文件范围进行审查。

**目标：** 删除个人微信支付与购买闭环，仅允许机构白名单账号生成详细报告，保留免费答疑和本人历史学习数据。

**设计依据：** `docs/superpowers/specs/2026-12-22-b2b-pilot-access-design.md`

**技术栈：** Next.js 16、React 19、TypeScript、Supabase、Vitest、Playwright。

## 全局约束

- 所有开发在 `/Users/xiaozelin/Documents/Kimi/Workspaces/Lexora Edu/中文/product`；保留用户已有修改，不做无关重构。
- 免费答疑沿用现有 usage 每日配额，不因白名单无限免费。
- 未授权生成返回 403；跨用户读取保持 404；白名单服务异常失败关闭。
- 撤销后禁止创建、运行和重试新报告，但本人历史报告、作文、改写、对话和导出保持可用。
- 不显示个人价格、套餐、购买次数或退款入口；不建设机构／教师后台。
- 保留既有数据库表和迁移；仅新增 `0015_pilot_access.sql`，不执行生产迁移，不授予或撤销真实用户。
- 白名单由按邮箱操作的服务端管理脚本维护，不新增公开权限状态 API 或管理 RPC。
- 删除个人支付运行链路及专用测试；不因测试难修而保留微信支付备用路径。
- 不新增依赖，不发布、不部署、不调用真实支付、不发送对外信息。
- 先写能证明旧行为错误／新行为缺失的回归测试，再实现；报告真实命令、数字与阻断。

## 接口契约

```ts
// src/lib/access/pilot.ts（服务端专用）
export class PilotReportAccessError extends Error {
  readonly status = 403;
  readonly code = 'PILOT_REPORT_ACCESS_REQUIRED';
}
export async function hasPilotReportAccess(userId: string): Promise<boolean>;
export async function requirePilotReportAccess(userId: string): Promise<void>;
```

`hasPilotReportAccess` 在授权有效时返回 true；无授权返回 false；数据库／服务异常抛错，不得当作 false 静默放行。`requirePilotReportAccess` 仅对“无有效授权”抛 `PilotReportAccessError`，底层故障保留为服务错误。调用方沿用项目的认证与错误映射约定。

## Task 1：白名单数据层与管理脚本

**文件范围：**
- Create: `supabase/migrations/0015_pilot_access.sql`
- Create: `src/lib/access/pilot.ts`（必要时可在本目录拆分服务端查询）
- Create: `scripts/manage-pilot-access.ts`
- Create: 针对 access／脚本／迁移的 `tests/unit`、`tests/integration`、`tests/security` 新测试
- 不修改报告路由、页面或支付文件。

**步骤：**
- [ ] 查看现有 Supabase service-role、迁移、RLS 和脚本约定；先写无授权、有效授权、撤销、数据库异常、非法邮箱／操作的失败测试。
- [ ] 新增 `pilot_access_grants`：`id uuid primary key default gen_random_uuid()`、`user_id uuid not null unique references auth.users(id) on delete cascade`、`institution_name text not null`、`status text not null check (status in ('active','revoked'))`、`granted_by text not null`、`created_at timestamptz not null default now()`、`revoked_at timestamptz`。
- [ ] 约束 `revoked_at` 与状态一致；启用 RLS，仅允许本人 SELECT 自己的记录；禁止 anon/authenticated INSERT/UPDATE/DELETE。service-role 管理直接写表，不创建 RPC。
- [ ] 实现两个接口；有效授权仅 `status='active'`。不在浏览器暴露 service-role 或机构名单。
- [ ] 管理脚本支持 `status --email <email>`、`grant --email <email> --institution <name> --granted-by <operator>`、`revoke --email <email> --granted-by <operator>`；参数缺失和非空校验失败时非零退出。通过现有 Admin/service-role 用户查询定位邮箱，按用户唯一记录授予或撤销。grant 清空 `revoked_at`，revoke 写入时间；不得打印 service key。
- [ ] 测试 RLS、本人只读、他人不可见、客户端不可写和 service-role 可管理；如本地 Supabase 不可用，分别记录未执行的在线测试，不把静态检查当作 RLS 通过。
- [ ] 运行本任务测试并自审；将结果写入任务报告。

## Task 2：彻底退出个人支付

**文件范围：**
- Delete: `src/lib/billing/**`、`src/lib/entitlements/**`、`src/app/api/billing/**`、`src/app/refunds/**`、`src/components/billing/**`
- Delete: 个人支付、订单、退款、履约、微信、Fake Provider 专用测试与 `tests/e2e/billing-flow.spec.ts`
- Delete: `scripts/reconcile-billing.ts`
- Modify: 仅支付相关的 `scripts/*production*`／环境检查文件、`.env.example`（如存在）、`next.config.ts`（仅确有支付引用时）
- Create: 必要的支付退出单元／静态回归测试。
- 不修改报告路由、普通页面、共享 UI 错误文件或白名单模块。

**步骤：**
- [ ] 盘点上述范围内的生产引用和专用测试，记录会被其他任务处理的共享调用点，避免为通过局部类型检查而恢复支付。
- [ ] 写回归：个人支付源码与路由不存在，生产环境检查不再要求微信商户／支付回调／退款配置。
- [ ] 删除微信/Fake Provider、订单、退款、权益服务、checkout/webhook/orders/refunds/credits API、购买组件和公开退款页，使旧 URL 由 Next.js 返回 404。
- [ ] 清理仅服务于支付的脚本、环境变量与生产检查；不改动认证、模型、Supabase、免费 usage 配额配置。
- [ ] 历史 `0010`、`0014` 等迁移和线上旧表保留，不写删表语句。
- [ ] 运行本任务可独立运行的测试与静态搜索；说明共享调用点由 Task 3/4 清理，将结果写入任务报告。

## Task 3：报告生成统一白名单闸门

**文件范围：**
- Modify: `src/app/api/reports/route.ts`、`src/app/api/reports/[id]/route.ts`（仅确有生成／权益引用时）
- Modify: `src/app/api/tasks/[id]/run/route.ts`、`src/app/api/tasks/[id]/retry/route.ts`、`src/lib/tasks/cron.ts`（仅确有权益引用时）
- Modify: `src/app/api/chat/route.ts`、`src/lib/chat/coordinator.ts`、`src/lib/chat/service.ts`、`src/lib/grading/report-detail.ts`（仅确有生成／权益引用时）
- Modify: `src/lib/ui-errors.ts`（仅添加试点权限错误映射并清理支付专用映射）
- Modify: 现有报告、聊天、任务 API 测试；Create: `tests/integration/pilot-report-access.test.ts` 或对应现有测试。
- 不修改 access 实现、支付目录或 React 页面。

**步骤：**
- [ ] 先定位所有报告创建、聊天详细批改、任务 run/retry/cron 的权益预占、提交、取消与余额调用；把“新报告生成权限”和“历史记录读取权限”分别列出。
- [ ] 写失败测试：已登录未授权的报告创建和聊天详细请求返回 403；run/retry 不能绕过；有效授权可继续；服务异常不放行；跨用户历史读取仍 404。
- [ ] 在认证和输入／所有权校验之后、模型任务创建之前调用 `requirePilotReportAccess(user.id)`；删除权益预占、按篇提交和支付余额依赖。
- [ ] 重试只允许任务所有者且必须有当前有效白名单；历史报告 GET、追问、改写、导出不得因撤销而被误加白名单限制，除非该操作实际会创建一份新的详细报告。
- [ ] 保留 usage 配额、报告证据完整性、取消逻辑和已有错误约定；不因权益删除而放开匿名或跨用户访问。
- [ ] 运行报告／聊天／任务相关 unit、integration、security 测试，记录真实结果并自审。

## Task 4：机构试点页面与公开文案

**文件范围：**
- Modify: `src/app/reports/new/page.tsx`、`src/app/reports/[id]/page.tsx`
- Modify: `src/components/essay-composer.tsx`、`src/components/auth-panel.tsx`、`src/components/product-history.tsx`、`src/components/ui/user-menu.tsx`、`src/components/site-footer.tsx`（仅确有购买／退款／价格引用时）
- Modify: `src/components/marketing/**`、`src/app/login/page.tsx`、`src/app/terms/page.tsx`、`src/app/privacy/page.tsx`（仅确有支付文案时）
- Modify: 相关 CSS（只在试点状态需要样式时）
- Modify: 除 `billing-flow.spec.ts` 外的营销、认证、报告工作区 E2E 与相关 UI 测试。
- 不修改 API、access、数据库、支付 lib 或环境脚本。

**步骤：**
- [ ] 盘点 `CheckoutButtons`、`/api/billing/credits`、价格、套餐、退款和购买次数的所有 UI 引用；先写“未授权显示机构开通提示且无价格／购买”“授权可提交且不扣次”的回归。
- [ ] 服务端页面用 `hasPilotReportAccess` 获取当前用户权限，作为 `canGenerateReport` 布尔值注入客户端；数据库异常按现有错误边界处理，不默认 true。不得新造公开权限状态 API。
- [ ] 报告表单：白名单用户保留作文输入、上传、保存和提交；非白名单显示“机构试点功能，请联系机构管理员开通”，禁用新报告提交但仍可使用免费答疑。删除 `remainingCredits`、购买按钮、扣次提示和余额请求。
- [ ] 历史未解锁报告页不再出现购买死端；改为机构开通咨询与返回免费答疑，不遮蔽已解锁历史报告。
- [ ] 首页、注册、导航、FAQ／样例 CTA 统一为“机构试点／机构合作”，保留查看样例和免费答疑路径；去除 99 元、699 元、自动续费、个人购买、按篇扣费及退款承诺。
- [ ] 条款和隐私说明机构试点账号由机构开通、数据处理与保存规则；删除退款页链接和“当前未开通支付”等过渡文案。客服联系沿用项目已有邮箱，不虚构机构名称、合同或成功案例。
- [ ] 运行相关 UI 单测和可控的核心 E2E，检查移动端无横向溢出；记录实际结果。

## Task 5：集成清理、独立审查与完整验证

**文件范围：** 仅处理前四项集成后确认的编译错误、遗漏支付引用和测试冲突；不做额外功能。

- [ ] 全仓搜索 `billing`、`checkout`、`wechat`、`WECHAT`、`refund`、`remainingCredits`、`99 元`、`699 元`。区分历史迁移／历史文档与运行代码；运行代码不得再依赖个人支付。
- [ ] 解决任务边界的类型与测试引用，确保免费答疑、历史记录、跨用户 404、白名单失败关闭均有回归。
- [ ] 运行 `npm run typecheck`、`npm run test:unit`、`npm run test:security`、`npm run test:integration`、`npm run build`，分别保存结果；lint 使用排除 `.tmp` 生成物的真实源码范围或项目既有正确配置，不能将旧 lint 问题掩盖为通过。
- [ ] 启动受控开发服务器，运行机构白名单、免费答疑、报告历史、营销／认证核心 E2E；结束服务器，不留下后台进程。外部环境／Supabase／模型不可用时明确标记未验证。
- [ ] 独立最终审查：对照设计逐项检查权限、安全、数据兼容、UI 与测试；Critical/Important 必须修复并复测。
- [ ] 更新任务状态，交付删除清单、管理脚本用法、修改范围和真实测试矩阵；不声称已部署、已开通真实机构或完成在线生产验收。
