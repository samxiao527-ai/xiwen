-- 机构试点白名单：每个用户至多一条记录，管理仅经 service-role 直接写表。
create table public.pilot_access_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  institution_name text not null,
  status text not null check (status in ('active','revoked')),
  granted_by text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint pilot_access_grants_revocation_consistency check (
    (status = 'active' and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
  )
);

alter table public.pilot_access_grants enable row level security;
create policy pilot_access_grants_owner_select on public.pilot_access_grants
  for select to authenticated using (auth.uid() = user_id);

-- 浏览器角色只有本人只读；授予、重授和撤销只由 service-role 管理脚本执行。
revoke all on table public.pilot_access_grants from anon, authenticated;
grant select on table public.pilot_access_grants to authenticated;
grant select, insert, update, delete on table public.pilot_access_grants to service_role;
