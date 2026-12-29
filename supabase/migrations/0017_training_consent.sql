-- 数据训练条款的单独同意记录：每个用户一行，保存当前同意的条款版本与同意时间。
-- 与 consent_records（服务条款/隐私政策）分开存储、版本互不影响；随 auth 用户级联删除。
create table public.training_consent_records (
  user_id uuid primary key references auth.users(id) on delete cascade,
  terms_version text not null,
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 与 consent_records 相同：启用 RLS 并收回浏览器角色权限，读写仅由服务端服务角色执行。
alter table public.training_consent_records enable row level security;
revoke all on table public.training_consent_records from anon, authenticated;
