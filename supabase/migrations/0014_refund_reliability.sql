-- 退款可靠性：审批时原子重算金额；回收 free + reserved，且后续结算不复活余额。
-- 不修改 0010/0011 历史迁移；本文件可独立前向应用到已有数据库。

-- 标记某个具体预占 attempt 已在退款回收中计入 revoked。
-- 保留 attempt 而非布尔值：同一 reservation 行以后复用并换新 attempt 时，旧标记自然失效。
alter table public.report_credit_reservations
  add column if not exists revoked_attempt_token uuid;

comment on column public.report_credit_reservations.revoked_attempt_token is
  '已随 grant 回收的 attempt；后续 release 不再改计数，commit 只在 revoked/committed 间转移';

-- 审批是退款金额的原子截止点。
-- 锁顺序与 apply_payment_event 一致为 order → refund；再以 grant 行锁与 commit/release 串行化。
-- 因此截止前已完成的 commit 必被计入，截止后的在途 commit 不会反向修改已提交渠道的金额。
drop function if exists public.decide_refund(uuid, uuid, boolean);
create or replace function public.decide_refund(
  p_refund_id uuid, p_admin_id uuid, p_approve boolean, p_per_report_cents integer
) returns public.refunds language plpgsql security definer set search_path = '' as $$
declare
  v public.refunds%rowtype;
  v_order public.orders%rowtype;
  v_order_id uuid;
  v_grant_id uuid;
  v_succeeded integer;
  v_amount integer;
begin
  select r.order_id into v_order_id from public.refunds r where r.id = p_refund_id;
  if v_order_id is null then raise exception 'refund_not_found'; end if;

  select * into v_order from public.orders o where o.id = v_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  select * into v from public.refunds r where r.id = p_refund_id for update;
  if not found then raise exception 'refund_not_found'; end if;
  if v.status <> 'requested' then raise exception 'refund_not_requested'; end if;

  if not p_approve then
    update public.refunds r set status = 'rejected', decided_by = p_admin_id, decided_at = now(), updated_at = now()
      where r.id = v.id returning * into v;
    return v;
  end if;

  if v_order.status <> 'paid' then raise exception 'invalid_transition: % -> refund_pending', v_order.status; end if;

  -- commit_report_credit / release_report_credit 都先锁同一 grant，保证计数与审批状态原子排序。
  select g.id into v_grant_id from public.entitlement_grants g
    where g.order_id = v.order_id::text for update;
  select count(*)::integer into v_succeeded
    from public.report_credit_reservations r
    where r.user_id = v.user_id and r.order_id = v.order_id::text and r.status = 'committed';
  -- 每篇单价由服务端从 catalog 读取后传入，SQL 不保存第二份价格。
  if p_per_report_cents is null or p_per_report_cents <= 0 then raise exception 'invalid_per_report_cents'; end if;
  v_amount := greatest(0, v_order.amount_cents - p_per_report_cents * v_succeeded);
  if v_amount <= 0 then raise exception 'not_refundable'; end if;

  update public.orders o set status = 'refund_pending', updated_at = now() where o.id = v_order.id;
  update public.refunds r set
    status = 'processing', amount_cents = v_amount,
    decided_by = p_admin_id, decided_at = now(), updated_at = now()
    where r.id = v.id returning * into v;
  return v;
end;
$$;

revoke all on function public.decide_refund(uuid, uuid, boolean, integer) from public, anon, authenticated;
grant execute on function public.decide_refund(uuid, uuid, boolean, integer) to service_role;

-- 回收全部未交付额度：free 与 reserved 都立即转入 revoked。
-- 每个 reserved attempt 留下标记，后续释放/提交只结算该 attempt，不重复增减 reserved。
create or replace function public.revoke_report_credits(p_order_id text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.entitlement_grants%rowtype;
  v_free integer;
  v_reclaim integer;
begin
  if p_reason is null or p_reason !~ '^[a-z0-9_]{1,100}$' then raise exception 'invalid_reason'; end if;
  select * into v from public.entitlement_grants g where g.order_id = trim(p_order_id) for update;
  if not found then raise exception 'grant_not_found'; end if;
  v_free := v.total_credits - v.reserved_credits - v.committed_credits - v.revoked_credits;
  v_reclaim := v_free + v.reserved_credits;
  if v_reclaim <= 0 then return; end if;

  update public.report_credit_reservations r set
    revoked_attempt_token = r.attempt_token,
    updated_at = now()
    where r.grant_id = v.id and r.status = 'reserved';
  update public.entitlement_grants g set
    reserved_credits = 0,
    revoked_credits = revoked_credits + v_reclaim,
    updated_at = now()
    where g.id = v.id;
  insert into public.entitlement_ledger (user_id, grant_id, order_id, event_kind, reason)
    values (v.user_id, v.id, v.order_id, 'revoke', p_reason)
    on conflict (grant_id) where event_kind = 'revoke' do nothing;
end;
$$;

-- 已回收 attempt 的正常提交：revoked → committed，总不可用次数不变，免费余额保持为 0。
-- 未标记 attempt 保持原语义；revoked>0 的历史在途数据仍按旧规则防止复活。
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
  if v.revoked_attempt_token = v.attempt_token then
    update public.entitlement_grants g set
      committed_credits = committed_credits + 1,
      revoked_credits = greatest(0, revoked_credits - 1),
      updated_at = now()
      where g.id = v.grant_id;
  else
    update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
      committed_credits = committed_credits + 1, updated_at = now() where g.id = v.grant_id;
  end if;
  insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind)
    values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, p_report_id, 'commit')
    on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

-- 已回收 attempt 的释放只改变预占状态，不再触碰 grant 计数，因此不会复活余额。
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
  if v.revoked_attempt_token is distinct from v.attempt_token then
    update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
      revoked_credits = case when revoked_credits > 0 then revoked_credits + 1 else revoked_credits end,
      updated_at = now()
      where g.id = v.grant_id;
  end if;
  insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
    values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'release', p_reason)
    on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
end;
$$;

-- 到期回收走与主动 commit/release 完全相同的计数规则，避免定时任务绕过防复活约束。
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
    if v.revoked_attempt_token = v.attempt_token then
      update public.entitlement_grants g set
        committed_credits = committed_credits + 1,
        revoked_credits = greatest(0, revoked_credits - 1),
        updated_at = now()
        where g.id = v.grant_id;
    else
      update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
        committed_credits = committed_credits + 1, updated_at = now() where g.id = v.grant_id;
    end if;
    insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
      values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'commit', 'recovered_complete')
      on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
  else
    update public.report_credit_reservations r set status = 'released', release_reason = 'lease_expired', updated_at = now()
      where r.id = v.id;
    if v.revoked_attempt_token is distinct from v.attempt_token then
      update public.entitlement_grants g set reserved_credits = greatest(0, reserved_credits - 1),
        revoked_credits = case when revoked_credits > 0 then revoked_credits + 1 else revoked_credits end,
        updated_at = now()
        where g.id = v.grant_id;
    end if;
    insert into public.entitlement_ledger (user_id, grant_id, reservation_id, attempt_token, order_id, report_id, event_kind, reason)
      values (v.user_id, v.grant_id, v.id, v.attempt_token, v.order_id, v.report_id, 'release', 'lease_expired')
      on conflict (reservation_id, attempt_token, event_kind) where event_kind in ('reserve', 'commit', 'release') do nothing;
  end if;
  return true;
end;
$$;

-- 修复迁移上线前已经成功退款、但仍留有 free/reserved 的存量 grant。
-- 新函数在 grant 锁内修复计数；重放只更新尚需回收的额度，revoke 账本受唯一索引保护。
do $$
declare
  v_order_id text;
begin
  for v_order_id in
    select g.order_id
    from public.entitlement_grants g
    join public.refunds r on r.order_id::text = g.order_id and r.status = 'succeeded'
    where g.total_credits - g.committed_credits - g.revoked_credits > 0
  loop
    perform public.revoke_report_credits(v_order_id, 'refund_succeeded');
  end loop;
end;
$$;
