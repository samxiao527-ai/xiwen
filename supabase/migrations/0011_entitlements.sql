-- 权益账本：grant（按 orderId 幂等发放）、预占—提交—释放、只追加账本。
-- 锁顺序与 usage 系统一致：所有函数先读（不锁）再按 grant → reservation 顺序加锁。
create table public.entitlement_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id text not null check (length(order_id) between 1 and 200),
  kind text not null check (kind in ('single_report', 'bundle_8_reports_90d')),
  total_credits integer not null check (total_credits between 1 and 100),
  reserved_credits integer not null default 0 check (reserved_credits >= 0),
  committed_credits integer not null default 0 check (committed_credits >= 0),
  revoked_credits integer not null default 0 check (revoked_credits >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id),
  check (reserved_credits + committed_credits + revoked_credits <= total_credits)
);

create table public.report_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid not null references public.entitlement_grants(id) on delete cascade,
  order_id text not null,
  request_id text not null check (length(request_id) between 1 and 200),
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'released')),
  attempt_token uuid not null default gen_random_uuid(),
  report_id uuid references public.reports(id) on delete set null,
  release_reason text,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  committed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id)
);
-- 一份报告最多绑定一次已核销预占；报告删除后绑定置空，账本仍留 report_id 文本。
create unique index report_credit_reservations_committed_report
  on public.report_credit_reservations (report_id) where status = 'committed' and report_id is not null;
create index report_credit_reservations_expiry on public.report_credit_reservations (status, expires_at);
create index report_credit_reservations_report on public.report_credit_reservations (report_id) where report_id is not null;

create table public.entitlement_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  grant_id uuid references public.entitlement_grants(id) on delete set null,
  reservation_id uuid references public.report_credit_reservations(id) on delete set null,
  attempt_token uuid,
  order_id text,
  report_id uuid,
  event_kind text not null check (event_kind in ('grant', 'reserve', 'commit', 'release', 'revoke')),
  reason text,
  created_at timestamptz not null default now()
);
create unique index entitlement_ledger_grant_once on public.entitlement_ledger (grant_id) where event_kind = 'grant';
create unique index entitlement_ledger_revoke_once on public.entitlement_ledger (grant_id) where event_kind = 'revoke';
create unique index entitlement_ledger_reservation_attempt on public.entitlement_ledger (reservation_id, attempt_token, event_kind)
  where event_kind in ('reserve', 'commit', 'release');

alter table public.entitlement_grants enable row level security;
alter table public.report_credit_reservations enable row level security;
alter table public.entitlement_ledger enable row level security;
create policy entitlement_grants_owner_select on public.entitlement_grants
  for select to authenticated using (auth.uid() = user_id);
create policy report_credit_reservations_owner_select on public.report_credit_reservations
  for select to authenticated using (auth.uid() = user_id);
create policy entitlement_ledger_owner_select on public.entitlement_ledger
  for select to authenticated using (auth.uid() = user_id);
-- 只追加账本：客户端（含本人）对三张表只有 SELECT，写只经 service_role 的 RPC。
revoke insert, update, delete on public.entitlement_grants from anon, authenticated;
revoke insert, update, delete on public.report_credit_reservations from anon, authenticated;
revoke insert, update, delete on public.entitlement_ledger from anon, authenticated;

-- 回收单条过期预占：报告已 complete 视为已交付，自动核销；否则释放返还。
create or replace function public.settle_expired_report_credit(p_reservation_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_grant_id uuid;
  v public.report_credit_reservations%rowtype;
  v_report_status text;
begin
  select r.grant_id into v_grant_id from public.report_credit_reservations r where r.id = p_reservation_id;
  if v_grant_id is null then return false; end if;
  perform 1 from public.entitlement_grants g where g.id = v_grant_id for update;
  select * into v from public.report_credit_reservations r where r.id = p_reservation_id for update;
  if not found or v.status <> 'reserved' or v.expires_at > now() then return false; end if;
  if v.report_id is not null then
    select rp.status into v_report_status from public.reports rp where rp.id = v.report_id;
  end if;
  if v_report_status = 'complete' then
    update public.report_credit_reservations r set status = 'committed', committed_at = now(), updated_at = now()
      where r.id = v.id;
    update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
      committed_credits = committed_credits + 1, updated_at = now() where g.id = v.grant_id;
    insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
      values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'commit', 'recovered_complete')
      on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
  else
    update public.report_credit_reservations r set status = 'released', release_reason = 'lease_expired', updated_at = now()
      where r.id = v.id;
    -- 退款后释放不复活余额：已退款 grant 的在途名额释放时转入已回收（refund 已覆盖该名额）。
    update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
      revoked_credits = case when revoked_credits > 0 then revoked_credits + 1 else revoked_credits end,
      updated_at = now()
      where g.id = v.grant_id;
    insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
      values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'release', 'lease_expired')
      on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
  end if;
  return true;
end;
$$;

create or replace function public.grant_report_credits(
  p_user_id uuid, p_order_id text, p_kind text, p_total_credits integer, p_expires_at timestamptz default null
) returns table (grant_id uuid, replayed boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v public.entitlement_grants%rowtype;
begin
  if p_order_id is null or length(trim(p_order_id)) not between 1 and 200 then raise exception 'invalid_order_id'; end if;
  if p_kind not in ('single_report', 'bundle_8_reports_90d') then raise exception 'invalid_kind'; end if;
  if p_total_credits is null or p_total_credits not between 1 and 100 then raise exception 'invalid_credits'; end if;
  p_order_id := trim(p_order_id);

  insert into public.entitlement_grants (user_id, order_id, kind, total_credits, expires_at)
    values (p_user_id, p_order_id, p_kind, p_total_credits, p_expires_at)
    on conflict (order_id) do nothing
    returning * into v;
  if v.id is null then
    select * into v from public.entitlement_grants g where g.order_id = p_order_id;
    if v.user_id <> p_user_id then raise exception 'order_mismatch'; end if;
    return query select v.id, true;
    return;
  end if;
  insert into public.entitlement_ledger (user_id, grant_id, order_id, event_kind)
    values (p_user_id, v.id, p_order_id, 'grant')
    on conflict (grant_id) where event_kind = 'grant' do nothing;
  return query select v.id, false;
end;
$$;

create or replace function public.reserve_report_credit(
  p_user_id uuid, p_order_id text, p_request_id text, p_ttl_seconds integer default 86400
) returns table (
  reservation_id uuid, user_id uuid, grant_id uuid, order_id text, request_id text,
  status text, attempt_token uuid, report_id uuid, release_reason text, expires_at timestamptz, replayed boolean
) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_existing public.report_credit_reservations%rowtype;
  v_grant public.entitlement_grants%rowtype;
  v_reservation public.report_credit_reservations%rowtype;
  v_expired_id uuid;
begin
  if p_request_id is null or length(trim(p_request_id)) not between 1 and 200 then raise exception 'invalid_request_id'; end if;
  if p_ttl_seconds is null or p_ttl_seconds not between 300 and 604800 then raise exception 'invalid_ttl'; end if;
  p_request_id := trim(p_request_id);

  -- 回收该用户所有到期预占，再决定是否发放新预占。
  for v_expired_id in
    select r.id from public.report_credit_reservations r
    where r.user_id = p_user_id and r.status = 'reserved' and r.expires_at <= now()
    order by r.expires_at, r.id
  loop
    perform public.settle_expired_report_credit(v_expired_id);
  end loop;

  select * into v_existing from public.report_credit_reservations r
    where r.user_id = p_user_id and r.request_id = p_request_id;

  if v_existing.id is not null then
    -- 重放已存在请求：锁顺序仍为 grant → reservation。
    perform 1 from public.entitlement_grants g where g.id = v_existing.grant_id for update;
    select * into v_existing from public.report_credit_reservations r where r.id = v_existing.id for update;
    if v_existing.status = 'committed' then
      return query select v_existing.id, v_existing.user_id, v_existing.grant_id, v_existing.order_id,
        v_existing.request_id, v_existing.status, v_existing.attempt_token, v_existing.report_id,
        v_existing.release_reason, v_existing.expires_at, true;
      return;
    end if;
    if v_existing.status = 'reserved' and v_existing.expires_at > now() then
      update public.report_credit_reservations r set expires_at = now() + make_interval(secs => p_ttl_seconds), updated_at = now()
        where r.id = v_existing.id returning * into v_reservation;
      return query select v_reservation.id, v_reservation.user_id, v_reservation.grant_id, v_reservation.order_id,
        v_reservation.request_id, v_reservation.status, v_reservation.attempt_token, v_reservation.report_id,
        v_reservation.release_reason, v_reservation.expires_at, true;
      return;
    end if;
    -- released 或刚被回收的 reserved：在同一行上重新预占（换新 attempt 与新 grant）。
    if v_existing.status = 'reserved' then
      update public.report_credit_reservations r set status = 'released', release_reason = 'lease_expired', updated_at = now()
        where r.id = v_existing.id;
      update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1), updated_at = now()
        where g.id = v_existing.grant_id;
      insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
        values (v_existing.user_id, v_existing.grant_id, v_existing.id, v_existing.attempt_token, v_existing.order_id,
          v_existing.report_id, 'release', 'lease_expired')
        on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
    end if;
  end if;

  -- 选择发放来源：显式 order 或自动挑选最早到期且有剩余的次数。
  if p_order_id is not null then
    select * into v_grant from public.entitlement_grants g where g.order_id = trim(p_order_id) for update;
    if not found or v_grant.user_id <> p_user_id then raise exception 'grant_not_found'; end if;
    if v_grant.expires_at is not null and v_grant.expires_at <= now() then raise exception 'grant_expired'; end if;
  else
    select * into v_grant from public.entitlement_grants g
      where g.user_id = p_user_id
        and (g.expires_at is null or g.expires_at > now())
        and g.total_credits - g.reserved_credits - g.committed_credits - g.revoked_credits > 0
      order by g.expires_at asc nulls last, g.created_at asc, g.id asc
      limit 1 for update;
    if not found then raise exception 'no_credit'; end if;
  end if;
  if v_grant.total_credits - v_grant.reserved_credits - v_grant.committed_credits - v_grant.revoked_credits <= 0 then
    raise exception 'no_credit';
  end if;

  if v_existing.id is not null then
    update public.report_credit_reservations r set
      grant_id = v_grant.id, order_id = v_grant.order_id, status = 'reserved',
      attempt_token = gen_random_uuid(), report_id = null, release_reason = null, committed_at = null,
      expires_at = now() + make_interval(secs => p_ttl_seconds), updated_at = now()
      where r.id = v_existing.id returning * into v_reservation;
  else
    insert into public.report_credit_reservations (user_id, grant_id, order_id, request_id, expires_at)
      values (p_user_id, v_grant.id, v_grant.order_id, p_request_id, now() + make_interval(secs => p_ttl_seconds))
      returning * into v_reservation;
  end if;
  update public.entitlement_grants g set reserved_credits = reserved_credits + 1, updated_at = now()
    where g.id = v_grant.id;
  insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, event_kind)
    values (p_user_id, v_grant.id, v_reservation.id, v_reservation.attempt_token, v_grant.order_id, 'reserve');
  return query select v_reservation.id, v_reservation.user_id, v_reservation.grant_id, v_reservation.order_id,
    v_reservation.request_id, v_reservation.status, v_reservation.attempt_token, v_reservation.report_id,
    v_reservation.release_reason, v_reservation.expires_at, false;
end;
$$;

create or replace function public.attach_report_to_reservation(
  p_reservation_id uuid, p_attempt_token uuid, p_report_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_grant_id uuid;
  v public.report_credit_reservations%rowtype;
  v_owner uuid;
begin
  select r.grant_id into v_grant_id from public.report_credit_reservations r where r.id = p_reservation_id;
  if v_grant_id is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.entitlement_grants g where g.id = v_grant_id for update;
  select * into v from public.report_credit_reservations r where r.id = p_reservation_id for update;
  if not found or v.attempt_token <> p_attempt_token then raise exception 'attempt_conflict'; end if;
  if v.status = 'committed' then
    if v.report_id = p_report_id then return; end if;
    raise exception 'report_mismatch';
  end if;
  if v.status <> 'reserved' then raise exception 'reservation_released'; end if;
  select rp.user_id into v_owner from public.reports rp where rp.id = p_report_id;
  if v_owner is null or v_owner <> v.user_id then raise exception 'report_mismatch'; end if;
  if v.report_id is not null then
    if v.report_id = p_report_id then return; end if;
    raise exception 'report_mismatch';
  end if;
  update public.report_credit_reservations r set report_id = p_report_id, updated_at = now() where r.id = v.id;
end;
$$;

create or replace function public.commit_report_credit(
  p_reservation_id uuid, p_attempt_token uuid, p_report_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_grant_id uuid;
  v public.report_credit_reservations%rowtype;
  v_owner uuid;
begin
  select r.grant_id into v_grant_id from public.report_credit_reservations r where r.id = p_reservation_id;
  if v_grant_id is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.entitlement_grants g where g.id = v_grant_id for update;
  select * into v from public.report_credit_reservations r where r.id = p_reservation_id for update;
  if not found or v.attempt_token <> p_attempt_token then raise exception 'attempt_conflict'; end if;
  if v.status = 'committed' then
    if v.report_id = p_report_id then return; end if;
    raise exception 'report_mismatch';
  end if;
  if v.status <> 'reserved' then raise exception 'reservation_released'; end if;
  select rp.user_id into v_owner from public.reports rp where rp.id = p_report_id;
  if v_owner is null or v_owner <> v.user_id then raise exception 'report_mismatch'; end if;
  if exists(select 1 from public.report_credit_reservations r
    where r.report_id = p_report_id and r.status = 'committed' and r.id <> v.id) then
    raise exception 'report_already_bound';
  end if;
  update public.report_credit_reservations r set status = 'committed', report_id = p_report_id,
    committed_at = now(), updated_at = now() where r.id = v.id;
  update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
    committed_credits = committed_credits + 1, updated_at = now() where g.id = v.grant_id;
  insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind)
    values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, p_report_id, 'commit')
    on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

create or replace function public.release_report_credit(
  p_reservation_id uuid, p_attempt_token uuid, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_grant_id uuid;
  v public.report_credit_reservations%rowtype;
begin
  if p_reason is null or p_reason !~ '^[a-z0-9_]{1,100}$' then raise exception 'invalid_reason'; end if;
  select r.grant_id into v_grant_id from public.report_credit_reservations r where r.id = p_reservation_id;
  if v_grant_id is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.entitlement_grants g where g.id = v_grant_id for update;
  select * into v from public.report_credit_reservations r where r.id = p_reservation_id for update;
  if not found or v.attempt_token <> p_attempt_token then raise exception 'attempt_conflict'; end if;
  if v.status <> 'reserved' then return; end if;
  update public.report_credit_reservations r set status = 'released', release_reason = p_reason, updated_at = now()
    where r.id = v.id;
  -- 退款后释放不复活余额：已退款 grant 的在途名额释放时转入已回收（refund 已覆盖该名额）。
  update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
    revoked_credits = case when revoked_credits > 0 then revoked_credits + 1 else revoked_credits end,
    updated_at = now()
    where g.id = v.grant_id;
  insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
    values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'release', p_reason)
    on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

create or replace function public.revoke_report_credits(p_order_id text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.entitlement_grants%rowtype;
  v_free integer;
begin
  if p_reason is null or p_reason !~ '^[a-z0-9_]{1,100}$' then raise exception 'invalid_reason'; end if;
  select * into v from public.entitlement_grants g where g.order_id = trim(p_order_id) for update;
  if not found then raise exception 'grant_not_found'; end if;
  v_free := v.total_credits - v.reserved_credits - v.committed_credits - v.revoked_credits;
  if v_free <= 0 then return; end if;
  update public.entitlement_grants g set revoked_credits = revoked_credits + v_free, updated_at = now()
    where g.id = v.id;
  insert into public.entitlement_ledger (user_id, grant_id, order_id, event_kind, reason)
    values (v.user_id, v.id, v.order_id, 'revoke', p_reason)
    on conflict (grant_id) where event_kind = 'revoke' do nothing;
end;
$$;

create or replace function public.recover_expired_report_credits(p_batch_size integer default 50)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_expired_id uuid;
  v_recovered integer := 0;
begin
  if p_batch_size not between 1 and 100 then raise exception 'invalid_batch_size'; end if;
  for v_expired_id in
    select r.id from public.report_credit_reservations r
    where r.status = 'reserved' and r.expires_at <= now()
    order by r.expires_at, r.id limit p_batch_size
  loop
    if public.settle_expired_report_credit(v_expired_id) then
      v_recovered := v_recovered + 1;
    end if;
  end loop;
  return v_recovered;
end;
$$;

revoke all on function public.settle_expired_report_credit(uuid) from public, anon, authenticated;
revoke all on function public.grant_report_credits(uuid, text, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.reserve_report_credit(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.attach_report_to_reservation(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.commit_report_credit(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_report_credit(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.revoke_report_credits(text, text) from public, anon, authenticated;
revoke all on function public.recover_expired_report_credits(integer) from public, anon, authenticated;
grant execute on function public.settle_expired_report_credit(uuid) to service_role;
grant execute on function public.grant_report_credits(uuid, text, text, integer, timestamptz) to service_role;
grant execute on function public.reserve_report_credit(uuid, text, text, integer) to service_role;
grant execute on function public.attach_report_to_reservation(uuid, uuid, uuid) to service_role;
grant execute on function public.commit_report_credit(uuid, uuid, uuid) to service_role;
grant execute on function public.release_report_credit(uuid, uuid, text) to service_role;
grant execute on function public.revoke_report_credits(text, text) to service_role;
grant execute on function public.recover_expired_report_credits(integer) to service_role;
