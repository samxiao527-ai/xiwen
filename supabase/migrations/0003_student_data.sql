create table public.essays (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course text not null check (course in ('language_literature', 'literature')),
  level text not null check (level in ('SL', 'HL')),
  assessment_type text not null check (assessment_type in ('paper1', 'paper2')),
  title text not null,
  created_at timestamptz not null default now()
);

create table public.essay_revisions (
  id uuid primary key default gen_random_uuid(),
  essay_id uuid not null references public.essays(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision_number integer not null check (revision_number > 0),
  input jsonb not null,
  created_at timestamptz not null default now(),
  unique (essay_id, revision_number)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.essay_revisions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('pending', 'complete', 'failed')),
  model text,
  guide_version text not null,
  total_score integer,
  max_score integer,
  report jsonb,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status = 'complete' and report is not null and total_score is not null and max_score is not null) or status <> 'complete')
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  kind text not null check (kind in ('question', 'answer', 'refusal', 'paragraph_feedback')),
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index essays_user_created on public.essays (user_id, created_at desc);
create index revisions_essay on public.essay_revisions (essay_id, revision_number desc);
create index reports_revision on public.reports (revision_id, created_at desc);
create index messages_conversation on public.messages (conversation_id, created_at);

alter table public.essays enable row level security;
alter table public.essay_revisions enable row level security;
alter table public.reports enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy essays_owner_all on public.essays
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy revisions_owner_select on public.essay_revisions
  for select to authenticated using (auth.uid() = user_id);
create policy revisions_owner_insert on public.essay_revisions
  for insert to authenticated with check (
    auth.uid() = user_id and exists (
      select 1 from public.essays where id = essay_id and user_id = auth.uid()
    )
  );
create policy reports_owner_select on public.reports
  for select to authenticated using (auth.uid() = user_id);
create policy conversations_owner_all on public.conversations
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy messages_owner_select on public.messages
  for select to authenticated using (auth.uid() = user_id);
create policy messages_owner_insert on public.messages
  for insert to authenticated with check (
    auth.uid() = user_id and exists (
      select 1 from public.conversations where id = conversation_id and user_id = auth.uid()
    )
  );
