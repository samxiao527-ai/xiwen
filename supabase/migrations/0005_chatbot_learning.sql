-- 统一聊天、长期学习记忆与跨作文分析的向后兼容数据模型。
-- 只新增列和新表，不修改旧列语义；旧消息四种 kind 保持不变。

alter table public.conversations
  add column context jsonb,
  add column updated_at timestamptz not null default now();

alter table public.messages
  add column structured_content jsonb,
  add column client_request_id text;

alter table public.essay_revisions
  add column origin text not null default 'submitted' check (origin in ('submitted', 'saved_draft'));

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('grading', 'cross_essay_analysis')),
  status text not null check (status in ('pending', 'running', 'complete', 'failed', 'cancelled')),
  stage text not null default 'queued',
  input jsonb not null default '{}'::jsonb,
  result jsonb,
  idempotency_key text not null,
  completed_units integer not null default 0 check (completed_units >= 0),
  total_units integer check (total_units is null or total_units > 0),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  lease_expires_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create table public.learning_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('explicit', 'analytic')),
  category text not null check (category in ('preference', 'writing_trait', 'learning_track')),
  content text not null,
  status text not null default 'active' check (status in ('active', 'invalid')),
  valid_from timestamptz,
  valid_to timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memory_sources (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references public.learning_memories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  essay_id uuid not null references public.essays(id) on delete restrict,
  revision_id uuid references public.essay_revisions(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (memory_id, essay_id)
);

create table public.analysis_task_revisions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  essay_id uuid references public.essays(id) on delete set null,
  revision_id uuid references public.essay_revisions(id) on delete set null,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.essay_observations (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  essay_id uuid references public.essays(id) on delete set null,
  dimension text not null check (dimension in ('argumentation', 'structure', 'textual_evidence', 'analysis', 'language')),
  observation text not null,
  evidence jsonb not null default '[]'::jsonb,
  verified boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid references public.messages(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  filename text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes >= 0),
  storage_path text,
  extracted_text text,
  status text not null default 'ready' check (status in ('uploading', 'ready', 'failed')),
  created_at timestamptz not null default now()
);

create index tasks_user_created on public.tasks (user_id, created_at desc);
create index learning_memories_user_status on public.learning_memories (user_id, status);
create index memory_sources_memory on public.memory_sources (memory_id);
create index memory_sources_essay on public.memory_sources (essay_id);
create index analysis_task_revisions_task on public.analysis_task_revisions (task_id);
create index essay_observations_task on public.essay_observations (task_id);
create index attachments_user_created on public.attachments (user_id, created_at desc);
create index attachments_message on public.attachments (message_id);

-- 任一依赖作文被删除时，只把对应分析记忆标记为失效；
-- 明确记忆不连带删除或失效。来源行由本触发函数主动清理：
-- 若改靠外键级联，级联会先于触发器清空来源，导致无法定位依赖记忆。
create or replace function public.invalidate_analysis_memories_on_essay_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.learning_memories m
  set status = 'invalid', updated_at = now()
  where m.kind = 'analytic'
    and m.status = 'active'
    and m.id in (
      select s.memory_id from public.memory_sources s where s.essay_id = old.id
    );
  delete from public.memory_sources where essay_id = old.id;
  return old;
end;
$$;

create trigger essays_delete_invalidate_analysis_memories
  before delete on public.essays
  for each row execute function public.invalidate_analysis_memories_on_essay_delete();

-- 浏览器只能以本人身份写入 user 消息；assistant 消息和旧报告一样只由服务端生成。
drop policy messages_owner_insert on public.messages;
create policy messages_owner_insert on public.messages
  for insert to authenticated with check (
    auth.uid() = user_id
    and role = 'user'
    and exists (
      select 1 from public.conversations where id = conversation_id and user_id = auth.uid()
    )
  );

-- 新表全部启用 RLS：用户默认只能读取自己的服务端生成数据，
-- 写入一律由服务端在重新校验对象归属后通过服务角色执行。
alter table public.tasks enable row level security;
alter table public.learning_memories enable row level security;
alter table public.memory_sources enable row level security;
alter table public.analysis_task_revisions enable row level security;
alter table public.essay_observations enable row level security;
alter table public.attachments enable row level security;

create policy tasks_owner_select on public.tasks
  for select to authenticated using (auth.uid() = user_id);
create policy learning_memories_owner_select on public.learning_memories
  for select to authenticated using (auth.uid() = user_id);
create policy memory_sources_owner_select on public.memory_sources
  for select to authenticated using (auth.uid() = user_id);
create policy analysis_task_revisions_owner_select on public.analysis_task_revisions
  for select to authenticated using (auth.uid() = user_id);
create policy essay_observations_owner_select on public.essay_observations
  for select to authenticated using (auth.uid() = user_id);
create policy attachments_owner_select on public.attachments
  for select to authenticated using (auth.uid() = user_id);
