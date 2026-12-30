-- 学生端全功能账号：仅对显式开启 unlimited_qa 的有效试点授权账号放宽每账号每日 5 次答疑上限。
-- 默认 false，既有授权不受影响；全局预算、调用上限与单次输入限制保持不变。
alter table public.pilot_access_grants
  add column unlimited_qa boolean not null default false;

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
  if v_reserved + v_committed >= 5
    and not exists (
      select 1 from public.pilot_access_grants g
      where g.user_id = p_user_id and g.status = 'active' and g.unlimited_qa = true
    ) then
    raise exception 'quota_exceeded';
  end if;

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
