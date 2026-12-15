-- 账号域：条款同意记录、数据导出、注销编排与审计。
-- 同意与导出记录随 auth 用户级联删除；注销任务与审计日志不引用 auth.users，
-- 账号删除后仍需保留用于审计，且只保存计数与状态，不保存任何作文内容。
create table public.consent_records (
  user_id uuid primary key references auth.users(id) on delete cascade,
  terms_version text not null,
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.account_exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  downloaded_at timestamptz,
  created_at timestamptz not null default now()
);
create index account_exports_user on public.account_exports (user_id, created_at desc);

create table public.account_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'complete', 'failed')),
  current_step text not null default 'revoke_entitlements',
  steps jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index account_deletion_jobs_user on public.account_deletion_jobs (user_id, created_at desc);
-- 同一用户最多一条进行中任务：并发重复注销由数据库兜底（Service 层另对新鲜 running 任务返回 409）。
create unique index account_deletion_jobs_active on public.account_deletion_jobs (user_id)
  where status in ('pending', 'running', 'failed');

create table public.account_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index account_audit_log_user on public.account_audit_log (user_id, created_at desc);

-- 全部启用 RLS 并收回浏览器角色权限：读写一律由服务端校验归属后经服务角色执行。
alter table public.consent_records enable row level security;
alter table public.account_exports enable row level security;
alter table public.account_deletion_jobs enable row level security;
alter table public.account_audit_log enable row level security;
revoke all on table public.consent_records from anon, authenticated;
revoke all on table public.account_exports from anon, authenticated;
revoke all on table public.account_deletion_jobs from anon, authenticated;
revoke all on table public.account_audit_log from anon, authenticated;
