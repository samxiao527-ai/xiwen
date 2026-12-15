-- 免费答疑：原始预留、统一锁顺序、attempt 所有权、结果重放与共享限流。
create table public.usage_counters (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  kind text not null check (kind = 'free_qa'),
  reserved_count integer not null default 0 check (reserved_count >= 0),
  committed_count integer not null default 0 check (committed_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date, kind)
);

create table public.usage_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null check (length(request_id) between 1 and 200),
  usage_date date not null,
  budget_date date not null,
  kind text not null default 'free_qa' check (kind = 'free_qa'),
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'released')),
  attempt_token uuid not null default gen_random_uuid(),
  reserved_cost_cny numeric(12, 6) not null check (reserved_cost_cny >= 0),
  reserved_calls integer not null check (reserved_calls > 0),
  result jsonb,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id)
);

create table public.usage_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  reservation_id uuid references public.usage_reservations(id) on delete set null,
  attempt_token uuid,
  provider_call_id text,
  usage_date date not null,
  event_kind text not null check (event_kind in ('reserve', 'commit', 'release', 'model', 'ocr', 'retrieval', 'retry')),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  cost_cny numeric(12, 6) check (cost_cny is null or cost_cny >= 0),
  cost_status text not null default 'unknown' check (cost_status in ('priced', 'unknown')),
  call_status text not null default 'settled' check (call_status in ('pending', 'settled')),
  reason text,
  created_at timestamptz not null default now()
);
create unique index usage_events_state_attempt on public.usage_events (reservation_id, attempt_token, event_kind)
  where provider_call_id is null and event_kind in ('reserve', 'commit', 'release');
create unique index usage_events_provider_call on public.usage_events (reservation_id, provider_call_id)
  where provider_call_id is not null;
create index usage_reservations_expiry on public.usage_reservations (status, expires_at);
create index usage_events_user_date on public.usage_events (user_id, usage_date, created_at);
create index usage_reservations_attempt on public.usage_reservations (id, attempt_token);
create index usage_events_provider_attempt on public.usage_events (reservation_id, attempt_token, event_kind);

create table public.global_daily_budget (
  usage_date date primary key,
  reserved_cost_cny numeric(12, 6) not null default 0,
  settled_cost_cny numeric(12, 6) not null default 0,
  reserved_calls integer not null default 0,
  settled_calls integer not null default 0,
  unknown_calls integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.usage_counters enable row level security;
alter table public.usage_reservations enable row level security;
alter table public.usage_events enable row level security;
alter table public.global_daily_budget enable row level security;
create policy usage_counters_owner_select on public.usage_counters for select to authenticated using (auth.uid() = user_id);
create policy usage_reservations_owner_select on public.usage_reservations for select to authenticated using (auth.uid() = user_id);
create policy usage_events_owner_select on public.usage_events for select to authenticated using (auth.uid() = user_id);
revoke all on table public.global_daily_budget from anon, authenticated;

create or replace function public.reserve_free_qa(
  p_user_id uuid, p_request_id text, p_daily_budget_cny numeric default null,
  p_max_cost_cny numeric default 0, p_call_limit integer default 100,
  p_unknown_limit integer default 20, p_max_provider_calls integer default 3
) returns table (
  reservation_id uuid, user_id uuid, request_id text, usage_date date, status text,
  attempt_token uuid, result jsonb, expires_at timestamptz, replayed boolean
) language plpgsql security definer set search_path = '' as $$
declare
  v_date date := (now() at time zone 'Asia/Shanghai')::date;
  v_existing public.usage_reservations%rowtype;
  v_reservation public.usage_reservations%rowtype;
  v_expired public.usage_reservations%rowtype;
  v_expired_id uuid;
  v_expired_date date;
  v_reserved integer;
  v_committed integer;
  v_provider_calls integer;
  v_provider_cost numeric;
  v_budget public.global_daily_budget%rowtype;
begin
  if p_request_id is null or length(trim(p_request_id)) not between 1 and 200 then raise exception 'invalid_request_id'; end if;
  if p_max_cost_cny < 0 or p_call_limit < 1 or p_unknown_limit < 1 or p_max_provider_calls not between 1 and 10 then raise exception 'invalid_budget_config'; end if;
  if p_daily_budget_cny is not null and p_max_cost_cny <= 0 then raise exception 'missing_max_cost'; end if;
  p_request_id := trim(p_request_id);

  insert into public.global_daily_budget (usage_date) values (v_date) on conflict do nothing;
  select * into v_budget from public.global_daily_budget b where b.usage_date = v_date for update;
  insert into public.usage_counters (user_id, usage_date, kind) values (p_user_id, v_date, 'free_qa') on conflict do nothing;
  select c.reserved_count, c.committed_count into v_reserved, v_committed from public.usage_counters c
    where c.user_id = p_user_id and c.usage_date = v_date and c.kind = 'free_qa' for update;

  -- 每次预占回收该用户所有到期 attempt；每条仍按预算日→原计数器→reservation 加锁。
  for v_expired_id, v_expired_date in
    select r.id, r.budget_date from public.usage_reservations r
    where r.user_id = p_user_id and r.status = 'reserved' and r.expires_at <= now()
    order by r.budget_date, r.id
  loop
    perform 1 from public.global_daily_budget b where b.usage_date = v_expired_date for update;
    perform 1 from public.usage_counters c where c.user_id = p_user_id and c.usage_date = v_expired_date and c.kind = 'free_qa' for update;
    select * into v_expired from public.usage_reservations r where r.id = v_expired_id for update;
    if v_expired.status = 'reserved' and v_expired.expires_at <= now() then
      select count(*), coalesce(sum(e.cost_cny), 0) into v_provider_calls, v_provider_cost
        from public.usage_events e where e.reservation_id = v_expired.id and e.attempt_token = v_expired.attempt_token
        and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
      update public.usage_reservations r set status = 'released', updated_at = now() where r.id = v_expired.id;
      update public.usage_counters c set reserved_count = greatest(0, reserved_count - 1), updated_at = now()
        where c.user_id = v_expired.user_id and c.usage_date = v_expired.usage_date and c.kind = v_expired.kind;
      update public.global_daily_budget b set
        reserved_cost_cny = greatest(0, reserved_cost_cny - greatest(0, v_expired.reserved_cost_cny - v_provider_cost)),
        reserved_calls = greatest(0, reserved_calls - greatest(0, v_expired.reserved_calls - v_provider_calls)), updated_at = now()
        where b.usage_date = v_expired.budget_date;
      insert into public.usage_events (user_id, reservation_id, attempt_token, usage_date, event_kind, reason)
        values (v_expired.user_id, v_expired.id, v_expired.attempt_token, v_expired.usage_date, 'release', 'lease_expired')
        on conflict (reservation_id, attempt_token, event_kind) where provider_call_id is null and event_kind in ('reserve', 'commit', 'release') do nothing;
    end if;
  end loop;

  select * into v_budget from public.global_daily_budget b where b.usage_date = v_date;
  select c.reserved_count, c.committed_count into v_reserved, v_committed from public.usage_counters c
    where c.user_id = p_user_id and c.usage_date = v_date and c.kind = 'free_qa';
  select * into v_existing from public.usage_reservations r where r.user_id = p_user_id and r.request_id = p_request_id for update;
  if v_existing.id is not null and v_existing.status = 'committed' then
    return query select v_existing.id, v_existing.user_id, v_existing.request_id, v_existing.usage_date,
      v_existing.status, v_existing.attempt_token, v_existing.result, v_existing.expires_at, true;
    return;
  end if;
  if v_existing.id is not null and v_existing.status = 'reserved' then
    update public.usage_reservations r set expires_at = now() + interval '10 minutes', updated_at = now()
      where r.id = v_existing.id returning * into v_reservation;
    return query select v_reservation.id, v_reservation.user_id, v_reservation.request_id, v_reservation.usage_date,
      v_reservation.status, v_reservation.attempt_token, v_reservation.result, v_reservation.expires_at, true;
    return;
  end if;

  if v_budget.unknown_calls >= p_unknown_limit then raise exception 'unknown_limit_exceeded'; end if;
  if v_budget.settled_calls + v_budget.reserved_calls + p_max_provider_calls > p_call_limit then raise exception 'call_limit_exceeded'; end if;
  if p_daily_budget_cny is not null and v_budget.settled_cost_cny + v_budget.reserved_cost_cny + p_max_cost_cny > p_daily_budget_cny then raise exception 'budget_exceeded'; end if;
  if v_reserved + v_committed >= 5 then raise exception 'quota_exceeded'; end if;

  if v_existing.id is not null then
    update public.usage_reservations r set status = 'reserved', usage_date = v_date, budget_date = v_date,
      attempt_token = gen_random_uuid(), reserved_cost_cny = p_max_cost_cny, reserved_calls = p_max_provider_calls,
      result = null, expires_at = now() + interval '10 minutes', updated_at = now()
      where r.id = v_existing.id returning * into v_reservation;
  else
    insert into public.usage_reservations (user_id, request_id, usage_date, budget_date, reserved_cost_cny, reserved_calls)
      values (p_user_id, p_request_id, v_date, v_date, p_max_cost_cny, p_max_provider_calls) returning * into v_reservation;
  end if;
  update public.usage_counters c set reserved_count = reserved_count + 1, updated_at = now()
    where c.user_id = p_user_id and c.usage_date = v_date and c.kind = 'free_qa';
  update public.global_daily_budget b set reserved_cost_cny = reserved_cost_cny + p_max_cost_cny,
    reserved_calls = reserved_calls + p_max_provider_calls, updated_at = now() where b.usage_date = v_date;
  insert into public.usage_events (user_id, reservation_id, attempt_token, usage_date, event_kind)
    values (p_user_id, v_reservation.id, v_reservation.attempt_token, v_date, 'reserve');
  return query select v_reservation.id, v_reservation.user_id, v_reservation.request_id, v_reservation.usage_date,
    v_reservation.status, v_reservation.attempt_token, v_reservation.result, v_reservation.expires_at, false;
end;
$$;

create or replace function public.commit_free_qa_usage(
  p_reservation_id uuid, p_attempt_token uuid, p_result jsonb default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.usage_reservations%rowtype;
  v_date date;
  v_provider_calls integer;
  v_provider_cost numeric;
begin
  select r.budget_date into v_date from public.usage_reservations r where r.id = p_reservation_id;
  if v_date is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.global_daily_budget b where b.usage_date = v_date for update;
  perform 1 from public.usage_counters c where c.user_id = (select r.user_id from public.usage_reservations r where r.id = p_reservation_id)
    and c.usage_date = v_date and c.kind = 'free_qa' for update;
  select * into v from public.usage_reservations r where r.id = p_reservation_id for update;
  if not found or v.attempt_token <> p_attempt_token then raise exception 'attempt_conflict'; end if;
  if v.status = 'committed' then return; end if;
  if v.status <> 'reserved' or v.expires_at <= now() then raise exception 'reservation_released'; end if;
  select count(*), coalesce(sum(e.cost_cny), 0) into v_provider_calls, v_provider_cost from public.usage_events e
    where e.reservation_id = v.id and e.attempt_token = v.attempt_token and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
  update public.usage_reservations r set status = 'committed', result = p_result, updated_at = now() where r.id = v.id;
  update public.usage_counters c set reserved_count = greatest(0, reserved_count - 1), committed_count = committed_count + 1, updated_at = now()
    where c.user_id = v.user_id and c.usage_date = v.usage_date and c.kind = v.kind;
  update public.global_daily_budget b set
    reserved_cost_cny = greatest(0, reserved_cost_cny - greatest(0, v.reserved_cost_cny - v_provider_cost)),
    reserved_calls = greatest(0, reserved_calls - greatest(0, v.reserved_calls - v_provider_calls)), updated_at = now()
    where b.usage_date = v.budget_date;
  insert into public.usage_events (user_id, reservation_id, attempt_token, usage_date, event_kind)
    values (v.user_id, v.id, v.attempt_token, v.usage_date, 'commit')
    on conflict (reservation_id, attempt_token, event_kind) where provider_call_id is null and event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

create or replace function public.release_free_qa_reservation(
  p_reservation_id uuid, p_attempt_token uuid, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.usage_reservations%rowtype;
  v_date date;
  v_provider_calls integer;
  v_provider_cost numeric;
begin
  select r.budget_date into v_date from public.usage_reservations r where r.id = p_reservation_id;
  if v_date is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.global_daily_budget b where b.usage_date = v_date for update;
  perform 1 from public.usage_counters c where c.user_id = (select r.user_id from public.usage_reservations r where r.id = p_reservation_id)
    and c.usage_date = v_date and c.kind = 'free_qa' for update;
  select * into v from public.usage_reservations r where r.id = p_reservation_id for update;
  if not found or v.attempt_token <> p_attempt_token then raise exception 'attempt_conflict'; end if;
  if v.status <> 'reserved' then return; end if;
  select count(*), coalesce(sum(e.cost_cny), 0) into v_provider_calls, v_provider_cost from public.usage_events e
    where e.reservation_id = v.id and e.attempt_token = v.attempt_token and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
  update public.usage_reservations r set status = 'released', updated_at = now() where r.id = v.id;
  update public.usage_counters c set reserved_count = greatest(0, reserved_count - 1), updated_at = now()
    where c.user_id = v.user_id and c.usage_date = v.usage_date and c.kind = v.kind;
  update public.global_daily_budget b set
    reserved_cost_cny = greatest(0, reserved_cost_cny - greatest(0, v.reserved_cost_cny - v_provider_cost)),
    reserved_calls = greatest(0, reserved_calls - greatest(0, v.reserved_calls - v_provider_calls)), updated_at = now()
    where b.usage_date = v.budget_date;
  insert into public.usage_events (user_id, reservation_id, attempt_token, usage_date, event_kind, reason)
    values (v.user_id, v.id, v.attempt_token, v.usage_date, 'release', left(coalesce(p_reason, 'model_failed'), 500))
    on conflict (reservation_id, attempt_token, event_kind) where provider_call_id is null and event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

create or replace function public.begin_usage_call(
  p_user_id uuid, p_reservation_id uuid, p_attempt_token uuid, p_provider_call_id text, p_event_kind text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.usage_reservations%rowtype;
  v_date date;
  v_provider_calls integer;
begin
  if p_event_kind not in ('model', 'retrieval', 'retry') then raise exception 'invalid_event_kind'; end if;
  if p_provider_call_id is null or length(p_provider_call_id) not between 1 and 200 then raise exception 'invalid_provider_call'; end if;
  select r.budget_date into v_date from public.usage_reservations r where r.id = p_reservation_id;
  if v_date is null then raise exception 'attempt_conflict'; end if;
  perform 1 from public.global_daily_budget b where b.usage_date = v_date for update;
  perform 1 from public.usage_counters c where c.user_id = p_user_id and c.usage_date = v_date and c.kind = 'free_qa' for update;
  select * into v from public.usage_reservations r where r.id = p_reservation_id for update;
  if not found or v.user_id <> p_user_id or v.attempt_token <> p_attempt_token or v.status <> 'reserved' or v.expires_at <= now() then
    raise exception 'attempt_conflict';
  end if;
  if exists(select 1 from public.usage_events e where e.reservation_id = v.id and e.attempt_token = v.attempt_token
    and e.user_id = p_user_id and e.provider_call_id = p_provider_call_id and e.call_status = 'pending') then return; end if;
  select count(*) into v_provider_calls from public.usage_events e
    where e.reservation_id = v.id and e.attempt_token = v.attempt_token and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
  if v_provider_calls >= v.reserved_calls then raise exception 'call_limit_exceeded'; end if;
  update public.global_daily_budget b set reserved_calls = reserved_calls - 1, settled_calls = settled_calls + 1, updated_at = now()
    where b.usage_date = v.budget_date;
  insert into public.usage_events (user_id, reservation_id, attempt_token, provider_call_id, usage_date, event_kind, cost_status, call_status, reason)
    values (p_user_id, v.id, v.attempt_token, p_provider_call_id, v.usage_date, p_event_kind, 'unknown', 'pending', 'provider_call_pending');
end;
$$;

create or replace function public.record_usage_cost(
  p_user_id uuid, p_reservation_id uuid, p_attempt_token uuid, p_provider_call_id text,
  p_event_kind text, p_input_tokens integer, p_output_tokens integer, p_cost_cny numeric,
  p_call_limit integer default 100, p_unknown_limit integer default 20, p_reason text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.usage_reservations%rowtype;
  v_duplicate public.usage_events%rowtype;
  v_date date := (now() at time zone 'Asia/Shanghai')::date;
  v_budget public.global_daily_budget%rowtype;
  v_provider_cost numeric;
  v_cost_release numeric;
begin
  if p_event_kind not in ('model', 'ocr', 'retrieval', 'retry') then raise exception 'invalid_event_kind'; end if;
  if p_provider_call_id is null or length(p_provider_call_id) not between 1 and 200 then raise exception 'invalid_provider_call'; end if;
  if (p_input_tokens is not null and p_input_tokens < 0) or (p_output_tokens is not null and p_output_tokens < 0)
    or (p_cost_cny is not null and p_cost_cny < 0) then raise exception 'invalid_usage'; end if;
  if p_reservation_id is not null then
    select r.budget_date into v_date from public.usage_reservations r where r.id = p_reservation_id;
    if v_date is null then raise exception 'attempt_conflict'; end if;
  end if;
  insert into public.global_daily_budget (usage_date) values (v_date) on conflict do nothing;
  select * into v_budget from public.global_daily_budget b where b.usage_date = v_date for update;
  insert into public.usage_counters (user_id, usage_date, kind) values (p_user_id, v_date, 'free_qa') on conflict do nothing;
  perform 1 from public.usage_counters c where c.user_id = p_user_id and c.usage_date = v_date and c.kind = 'free_qa' for update;

  -- 已结束的完全相同事件只按原用户和 attempt 幂等返回；新旧事件均不能冒用他人 providerCallId。
  select * into v_duplicate from public.usage_events e
    where e.reservation_id is not distinct from p_reservation_id and e.provider_call_id = p_provider_call_id;
  if v_duplicate.id is not null then
    if v_duplicate.user_id <> p_user_id or v_duplicate.attempt_token is distinct from p_attempt_token then raise exception 'attempt_conflict'; end if;
    if v_duplicate.call_status = 'settled' then
      if v_duplicate.event_kind = p_event_kind and v_duplicate.input_tokens is not distinct from p_input_tokens
        and v_duplicate.output_tokens is not distinct from p_output_tokens and v_duplicate.cost_cny is not distinct from p_cost_cny
        and coalesce(v_duplicate.reason, '') = left(coalesce(p_reason, ''), 500) then return;
      end if;
      raise exception 'provider_event_conflict';
    end if;
  end if;
  if p_reservation_id is not null then
    select * into v from public.usage_reservations r where r.id = p_reservation_id for update;
    if not found or v.user_id <> p_user_id or v.attempt_token <> p_attempt_token or v.status <> 'reserved' or v.expires_at <= now() then
      raise exception 'attempt_conflict';
    end if;
    if v_duplicate.id is null then raise exception 'call_slot_required'; end if;
  end if;
  if p_cost_cny is null and v_budget.unknown_calls >= p_unknown_limit then raise exception 'unknown_limit_exceeded'; end if;

  if v.id is not null then
    select coalesce(sum(e.cost_cny), 0) into v_provider_cost from public.usage_events e
      where e.reservation_id = v.id and e.attempt_token = v.attempt_token and e.id <> v_duplicate.id
      and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
    if v.reserved_cost_cny > 0 and v_provider_cost + coalesce(p_cost_cny, 0) > v.reserved_cost_cny then raise exception 'budget_exceeded'; end if;
    v_cost_release := greatest(0, least(v.reserved_cost_cny - v_provider_cost, coalesce(p_cost_cny, 0)));
    update public.global_daily_budget b set
      reserved_cost_cny = greatest(0, reserved_cost_cny - v_cost_release),
      settled_cost_cny = settled_cost_cny + coalesce(p_cost_cny, 0),
      unknown_calls = unknown_calls + case when p_cost_cny is null then 1 else 0 end, updated_at = now()
      where b.usage_date = v.budget_date;
    update public.usage_events e set input_tokens = p_input_tokens, output_tokens = p_output_tokens, cost_cny = p_cost_cny,
      cost_status = case when p_cost_cny is null then 'unknown' else 'priced' end, call_status = 'settled',
      reason = left(coalesce(p_reason, ''), 500) where e.id = v_duplicate.id;
  else
    -- 无 reservation 的外部事件独立申请一份容量；OCR 仅留给后续 H/I 调用，不接入免费答疑。
    if v_budget.settled_calls + v_budget.reserved_calls + 1 > p_call_limit then raise exception 'call_limit_exceeded'; end if;
    update public.global_daily_budget b set settled_cost_cny = settled_cost_cny + coalesce(p_cost_cny, 0),
      settled_calls = settled_calls + 1, unknown_calls = unknown_calls + case when p_cost_cny is null then 1 else 0 end,
      updated_at = now() where b.usage_date = v_date;
    insert into public.usage_events (user_id, reservation_id, attempt_token, provider_call_id, usage_date, event_kind,
      input_tokens, output_tokens, cost_cny, cost_status, call_status, reason)
      values (p_user_id, null, null, p_provider_call_id, v_date, p_event_kind,
        p_input_tokens, p_output_tokens, p_cost_cny, case when p_cost_cny is null then 'unknown' else 'priced' end,
        'settled', left(coalesce(p_reason, ''), 500));
  end if;
end;
$$;

create or replace function public.recover_expired_usage(p_batch_size integer default 50)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v public.usage_reservations%rowtype;
  v_expired_id uuid;
  v_expired_date date;
  v_expired_user uuid;
  v_provider_calls integer;
  v_provider_cost numeric;
  v_recovered integer := 0;
begin
  if p_batch_size not between 1 and 100 then raise exception 'invalid_batch_size'; end if;
  for v_expired_id, v_expired_date, v_expired_user in
    select r.id, r.budget_date, r.user_id from public.usage_reservations r
    where r.status = 'reserved' and r.expires_at <= now()
    order by r.budget_date, r.id limit p_batch_size
  loop
    perform 1 from public.global_daily_budget b where b.usage_date = v_expired_date for update;
    perform 1 from public.usage_counters c where c.user_id = v_expired_user and c.usage_date = v_expired_date and c.kind = 'free_qa' for update;
    select * into v from public.usage_reservations r where r.id = v_expired_id for update;
    if v.status = 'reserved' and v.expires_at <= now() then
      select count(*), coalesce(sum(e.cost_cny), 0) into v_provider_calls, v_provider_cost from public.usage_events e
        where e.reservation_id = v.id and e.attempt_token = v.attempt_token and e.event_kind in ('model', 'ocr', 'retrieval', 'retry');
      update public.usage_reservations r set status = 'released', updated_at = now() where r.id = v.id;
      update public.usage_counters c set reserved_count = greatest(0, reserved_count - 1), updated_at = now()
        where c.user_id = v.user_id and c.usage_date = v.usage_date and c.kind = v.kind;
      update public.global_daily_budget b set
        reserved_cost_cny = greatest(0, reserved_cost_cny - greatest(0, v.reserved_cost_cny - v_provider_cost)),
        reserved_calls = greatest(0, reserved_calls - greatest(0, v.reserved_calls - v_provider_calls)), updated_at = now()
        where b.usage_date = v.budget_date;
      insert into public.usage_events (user_id, reservation_id, attempt_token, usage_date, event_kind, reason)
        values (v.user_id, v.id, v.attempt_token, v.usage_date, 'release', 'lease_expired')
        on conflict (reservation_id, attempt_token, event_kind) where provider_call_id is null and event_kind in ('reserve', 'commit', 'release') do nothing;
      v_recovered := v_recovered + 1;
    end if;
  end loop;
  return v_recovered;
end;
$$;

create table public.api_rate_limits (
  identity_type text not null check (identity_type in ('user', 'ip')),
  identity text not null, route text not null,
  category text not null check (category in ('auth', 'upload', 'qa', 'report', 'general')),
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (identity_type, identity, route, category, window_start)
);
create index api_rate_limits_expiry on public.api_rate_limits (window_start);
alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from anon, authenticated;

create or replace function public.check_api_rate_limit(
  p_user_id uuid, p_ip text, p_route text, p_category text, p_limit integer, p_window_seconds integer
) returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_window timestamptz;
  v_count integer;
  v_retry integer := 0;
  v_identity record;
begin
  if p_category not in ('auth', 'upload', 'qa', 'report', 'general') then raise exception 'invalid_rate_category'; end if;
  if p_limit not between 1 and 100000 or p_window_seconds not between 1 and 86400 then raise exception 'invalid_rate_window'; end if;
  if p_user_id is null and nullif(trim(coalesce(p_ip, '')), '') is null then raise exception 'missing_rate_identity'; end if;
  if length(p_route) not between 1 and 500 or length(coalesce(p_ip, '')) > 200 then raise exception 'invalid_rate_identity'; end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  for v_identity in select * from (values ('user', p_user_id::text), ('ip', nullif(trim(coalesce(p_ip, '')), ''))) as i(identity_type, identity) loop
    if v_identity.identity is not null then
      insert into public.api_rate_limits as limits (identity_type, identity, route, category, window_start, request_count)
        values (v_identity.identity_type, v_identity.identity, p_route, p_category, v_window, 1)
        on conflict (identity_type, identity, route, category, window_start)
        do update set request_count = limits.request_count + 1 returning limits.request_count into v_count;
      if v_count > p_limit then
        v_retry := greatest(v_retry, ceil(extract(epoch from (v_window + make_interval(secs => p_window_seconds) - now())))::integer);
      end if;
    end if;
  end loop;
  return query select v_retry = 0, case when v_retry = 0 then 0 else greatest(v_retry, 1) end;
end;
$$;

revoke all on function public.reserve_free_qa(uuid, text, numeric, numeric, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.commit_free_qa_usage(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.release_free_qa_reservation(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.begin_usage_call(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.record_usage_cost(uuid, uuid, uuid, text, text, integer, integer, numeric, integer, integer, text) from public, anon, authenticated;
revoke all on function public.recover_expired_usage(integer) from public, anon, authenticated;
revoke all on function public.check_api_rate_limit(uuid, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_free_qa(uuid, text, numeric, numeric, integer, integer, integer) to service_role;
grant execute on function public.commit_free_qa_usage(uuid, uuid, jsonb) to service_role;
grant execute on function public.release_free_qa_reservation(uuid, uuid, text) to service_role;
grant execute on function public.begin_usage_call(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.record_usage_cost(uuid, uuid, uuid, text, text, integer, integer, numeric, integer, integer, text) to service_role;
grant execute on function public.recover_expired_usage(integer) to service_role;
grant execute on function public.check_api_rate_limit(uuid, text, text, text, integer, integer) to service_role;
