-- 支付、订单与退款：服务端定价的订单、状态机流转、支付事件幂等落库与人工退款。
-- 客户端只读自己的订单/退款，不能写任何状态；支付事件表不对客户端开放。
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  sku text not null check (sku in ('single_report', 'bundle_8_reports_90d')),
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'CNY' check (currency = 'CNY'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'cancelled', 'refund_pending', 'refunded')),
  provider text not null check (provider in ('fake', 'wechat')),
  provider_order_id text,
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index orders_user_created on public.orders (user_id, created_at desc);
create unique index orders_provider_order_id on public.orders (provider, provider_order_id) where provider_order_id is not null;

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('fake', 'wechat')),
  provider_event_id text not null check (length(provider_event_id) between 1 and 200),
  event_type text not null check (event_type in ('payment.succeeded', 'payment.failed', 'refund.succeeded')),
  order_id uuid references public.orders(id) on delete set null,
  amount_cents integer check (amount_cents is null or amount_cents >= 0),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);
create index payment_events_order on public.payment_events (order_id, created_at);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 0),
  reason text not null check (length(reason) between 1 and 500),
  status text not null default 'requested' check (status in ('requested', 'rejected', 'processing', 'succeeded', 'failed')),
  requested_by uuid not null references auth.users(id),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  provider_refund_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 每个订单同一时刻最多一条待处理或处理中的退款
create unique index refunds_one_active_per_order on public.refunds (order_id) where status in ('requested', 'processing');
create index refunds_user_created on public.refunds (user_id, created_at desc);

alter table public.orders enable row level security;
alter table public.payment_events enable row level security;
alter table public.refunds enable row level security;

revoke all on table public.orders from anon, authenticated;
revoke all on table public.payment_events from anon, authenticated;
revoke all on table public.refunds from anon, authenticated;
grant select on table public.orders to authenticated;
grant select on table public.refunds to authenticated;
create policy orders_owner_select on public.orders for select to authenticated using (auth.uid() = user_id);
create policy refunds_owner_select on public.refunds for select to authenticated using (auth.uid() = user_id);

-- 创建订单：金额由服务端 catalog 计算后传入；同一 (user_id, idempotency_key) 重试返回原订单。
create or replace function public.create_order(
  p_user_id uuid, p_sku text, p_amount_cents integer, p_provider text, p_idempotency_key text
) returns table (
  id uuid, user_id uuid, sku text, amount_cents integer, currency text, status text,
  provider text, provider_order_id text, paid_at timestamptz, created_at timestamptz, updated_at timestamptz,
  replayed boolean
) language plpgsql security definer set search_path = '' as $$
declare
  v public.orders%rowtype;
begin
  if p_sku not in ('single_report', 'bundle_8_reports_90d') then raise exception 'unknown_sku'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'invalid_amount'; end if;
  if p_provider not in ('fake', 'wechat') then raise exception 'unknown_provider'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 1 and 200 then raise exception 'invalid_idempotency_key'; end if;

  insert into public.orders (user_id, sku, amount_cents, provider, idempotency_key)
    values (p_user_id, p_sku, p_amount_cents, p_provider, trim(p_idempotency_key))
    returning * into v;
  return query select v.id, v.user_id, v.sku, v.amount_cents, v.currency, v.status, v.provider,
    v.provider_order_id, v.paid_at, v.created_at, v.updated_at, false;
  return;
  exception when unique_violation then
    select * into v from public.orders o where o.user_id = p_user_id and o.idempotency_key = trim(p_idempotency_key);
    if v.sku <> p_sku then raise exception 'idempotency_conflict'; end if;
    return query select v.id, v.user_id, v.sku, v.amount_cents, v.currency, v.status, v.provider,
      v.provider_order_id, v.paid_at, v.created_at, v.updated_at, true;
    return;
end;
$$;

-- 状态机流转：pending → paid/failed/cancelled；paid → refund_pending → refunded；其余拒绝。
create or replace function public.transition_order(
  p_order_id uuid, p_to text, p_provider_order_id text default null
) returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  v public.orders%rowtype;
begin
  select * into v from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;
  if not (
    (v.status = 'pending' and p_to in ('paid', 'failed', 'cancelled'))
    or (v.status = 'paid' and p_to = 'refund_pending')
    or (v.status = 'refund_pending' and p_to = 'refunded')
  ) then
    raise exception 'invalid_transition: % -> %', v.status, p_to;
  end if;
  update public.orders o set
    status = p_to,
    paid_at = case when p_to = 'paid' then now() else o.paid_at end,
    provider_order_id = coalesce(p_provider_order_id, o.provider_order_id),
    updated_at = now()
  where o.id = v.id
  returning * into v;
  return v;
end;
$$;

revoke all on function public.create_order(uuid, text, integer, text, text) from public, anon, authenticated;
revoke all on function public.transition_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_order(uuid, text, integer, text, text) to service_role;
grant execute on function public.transition_order(uuid, text, text) to service_role;

-- 支付回调：先以 (provider, provider_event_id) 幂等落库，再在同一事务内按状态机条件流转订单。
-- 重放事件只返回当前订单（applied=false）；乱序事件留痕但不流转（transitioned=false）；
-- 金额不符、未知订单、无待处理退款的退款成功事件一律抛错回滚，等待渠道重试与对账告警。
create or replace function public.apply_payment_event(
  p_provider text, p_provider_event_id text, p_event_type text,
  p_order_id uuid, p_amount_cents integer, p_provider_order_id text default null,
  p_refund_id uuid default null, p_provider_refund_id text default null, p_payload jsonb default '{}'::jsonb
) returns table (
  id uuid, user_id uuid, sku text, amount_cents integer, currency text, status text,
  provider text, provider_order_id text, paid_at timestamptz, created_at timestamptz, updated_at timestamptz,
  applied boolean, transitioned boolean
) language plpgsql security definer set search_path = '' as $$
declare
  v_event_id uuid;
  v public.orders%rowtype;
  v_refund public.refunds%rowtype;
  v_transitioned boolean := false;
begin
  if p_provider not in ('fake', 'wechat') then raise exception 'unknown_provider'; end if;
  if p_event_type not in ('payment.succeeded', 'payment.failed', 'refund.succeeded') then raise exception 'invalid_event_type'; end if;
  if p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200 then raise exception 'invalid_event_id'; end if;
  if not exists (select 1 from public.orders o where o.id = p_order_id) then raise exception 'order_not_found'; end if;

  begin
    insert into public.payment_events (provider, provider_event_id, event_type, order_id, amount_cents, payload)
      values (p_provider, p_provider_event_id, p_event_type, p_order_id, p_amount_cents, coalesce(p_payload, '{}'::jsonb))
      returning payment_events.id into v_event_id;
  exception when unique_violation then
    -- 重放事件：只返回当前订单，不再有任何副作用
    select * into v from public.orders o where o.id = p_order_id;
    if not found then raise exception 'order_not_found'; end if;
    return query select v.id, v.user_id, v.sku, v.amount_cents, v.currency, v.status, v.provider,
      v.provider_order_id, v.paid_at, v.created_at, v.updated_at, false, false;
    return;
  end;

  select * into v from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'order_not_found'; end if;

  if p_event_type = 'payment.succeeded' then
    if p_amount_cents is null or p_amount_cents <> v.amount_cents then raise exception 'amount_mismatch'; end if;
    if v.status = 'pending' then
      update public.orders o set status = 'paid', paid_at = now(),
        provider_order_id = coalesce(p_provider_order_id, o.provider_order_id), updated_at = now()
        where o.id = v.id returning * into v;
      v_transitioned := true;
    end if;
  elsif p_event_type = 'payment.failed' then
    if v.status = 'pending' then
      update public.orders o set status = 'failed', updated_at = now() where o.id = v.id returning * into v;
      v_transitioned := true;
    end if;
  else
    if p_refund_id is not null then
      select * into v_refund from public.refunds r where r.id = p_refund_id for update;
    else
      select * into v_refund from public.refunds r where r.order_id = v.id and r.status = 'processing' for update;
    end if;
    if v_refund.id is null or v_refund.order_id <> v.id or v_refund.status <> 'processing' then
      raise exception 'refund_not_pending';
    end if;
    if p_amount_cents is null or p_amount_cents <> v_refund.amount_cents then raise exception 'amount_mismatch'; end if;
    if v.status <> 'refund_pending' then raise exception 'invalid_transition: % -> refunded', v.status; end if;
    update public.orders o set status = 'refunded', updated_at = now() where o.id = v.id returning * into v;
    update public.refunds r set status = 'succeeded',
      provider_refund_id = coalesce(p_provider_refund_id, r.provider_refund_id), updated_at = now()
      where r.id = v_refund.id;
    v_transitioned := true;
  end if;

  return query select v.id, v.user_id, v.sku, v.amount_cents, v.currency, v.status, v.provider,
    v.provider_order_id, v.paid_at, v.created_at, v.updated_at, true, v_transitioned;
end;
$$;

revoke all on function public.apply_payment_event(text, text, text, uuid, integer, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_payment_event(text, text, text, uuid, integer, text, uuid, text, jsonb) to service_role;

-- 用户退款请求：仅本人已支付订单可退；金额由服务端按退款规则计算后传入；每订单最多一条进行中退款。
create or replace function public.request_refund(
  p_order_id uuid, p_user_id uuid, p_amount_cents integer, p_reason text
) returns public.refunds language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders%rowtype;
  v public.refunds%rowtype;
begin
  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found or v_order.user_id <> p_user_id then raise exception 'order_not_found'; end if;
  if v_order.status <> 'paid' then raise exception 'not_refundable'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > v_order.amount_cents then
    raise exception 'invalid_refund_amount';
  end if;
  if p_reason is null or length(trim(p_reason)) not between 1 and 500 then raise exception 'invalid_reason'; end if;
  if exists (select 1 from public.refunds r where r.order_id = p_order_id and r.status in ('requested', 'processing')) then
    raise exception 'refund_already_active';
  end if;
  begin
    insert into public.refunds (order_id, user_id, amount_cents, reason, requested_by)
      values (p_order_id, p_user_id, p_amount_cents, trim(p_reason), p_user_id)
      returning * into v;
  exception when unique_violation then
    raise exception 'refund_already_active';
  end;
  return v;
end;
$$;

-- 管理员审批：批准则退款进入 processing 且订单 paid → refund_pending（同一事务）；拒绝则订单保持 paid。
create or replace function public.decide_refund(
  p_refund_id uuid, p_admin_id uuid, p_approve boolean
) returns public.refunds language plpgsql security definer set search_path = '' as $$
declare
  v public.refunds%rowtype;
  v_order public.orders%rowtype;
begin
  select * into v from public.refunds r where r.id = p_refund_id for update;
  if not found then raise exception 'refund_not_found'; end if;
  if v.status <> 'requested' then raise exception 'refund_not_requested'; end if;
  select * into v_order from public.orders o where o.id = v.order_id for update;
  if p_approve then
    if v_order.status <> 'paid' then raise exception 'invalid_transition: % -> refund_pending', v_order.status; end if;
    update public.orders o set status = 'refund_pending', updated_at = now() where o.id = v_order.id;
    update public.refunds r set status = 'processing', decided_by = p_admin_id, decided_at = now(), updated_at = now()
      where r.id = v.id returning * into v;
  else
    update public.refunds r set status = 'rejected', decided_by = p_admin_id, decided_at = now(), updated_at = now()
      where r.id = v.id returning * into v;
  end if;
  return v;
end;
$$;

-- 渠道退款单号登记：仅 processing 状态可登记（批准后可安全重试提交）。
create or replace function public.mark_refund_submitted(
  p_refund_id uuid, p_provider_refund_id text
) returns public.refunds language plpgsql security definer set search_path = '' as $$
declare
  v public.refunds%rowtype;
begin
  select * into v from public.refunds r where r.id = p_refund_id for update;
  if not found then raise exception 'refund_not_found'; end if;
  if v.status <> 'processing' then raise exception 'refund_not_processing'; end if;
  if p_provider_refund_id is null or length(p_provider_refund_id) not between 1 and 200 then
    raise exception 'invalid_provider_refund_id';
  end if;
  update public.refunds r set provider_refund_id = p_provider_refund_id, updated_at = now()
    where r.id = v.id returning * into v;
  return v;
end;
$$;

revoke all on function public.request_refund(uuid, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.decide_refund(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.mark_refund_submitted(uuid, text) from public, anon, authenticated;
grant execute on function public.request_refund(uuid, uuid, integer, text) to service_role;
grant execute on function public.decide_refund(uuid, uuid, boolean) to service_role;
grant execute on function public.mark_refund_submitted(uuid, text) to service_role;
