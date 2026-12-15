create extension if not exists vector;

create table public.sources (
  id text primary key,
  title text not null,
  kind text not null check (kind in ('official', 'textbook', 'sample')),
  course text not null check (course in ('language_literature', 'literature')),
  guide_version text,
  status text not null check (status in ('staging', 'active', 'disabled')),
  rights_status text not null check (rights_status in ('pending', 'internal_pilot', 'confirmed')),
  checksum text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index one_active_official_guide_per_course
  on public.sources (course)
  where kind = 'official' and status = 'active';

create table public.knowledge_chunks (
  id text primary key,
  source_id text not null references public.sources(id) on delete cascade,
  ordinal integer not null,
  text text not null,
  page_start integer not null check (page_start > 0),
  page_end integer not null check (page_end >= page_start),
  chapter text not null,
  tags text[] not null default '{}',
  kind text not null check (kind in ('official_rubric', 'official_guide', 'textbook', 'sample')),
  assessment_type text check (assessment_type in ('paper1', 'paper2')),
  criterion text check (criterion in ('A', 'B', 'C', 'D')),
  guide_version text,
  embedding vector(1536),
  active boolean not null default true,
  unique (source_id, ordinal)
);

create index knowledge_chunks_lookup on public.knowledge_chunks (kind, assessment_type, criterion, active);
create index knowledge_chunks_embedding on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

alter table public.sources enable row level security;
alter table public.knowledge_chunks enable row level security;

create or replace function public.match_knowledge_chunks(
  query_embedding vector(1536),
  match_count integer,
  match_threshold double precision default 0.25,
  filter_kind text default null,
  filter_assessment text default null
)
returns table (
  id text,
  source_id text,
  text text,
  page_start integer,
  page_end integer,
  chapter text,
  tags text[],
  kind text,
  assessment_type text,
  criterion text,
  guide_version text,
  active boolean,
  similarity double precision
)
language sql
stable
security definer
set search_path = public
as $$
  select
    chunk.id, chunk.source_id, chunk.text, chunk.page_start, chunk.page_end,
    chunk.chapter, chunk.tags, chunk.kind, chunk.assessment_type,
    chunk.criterion, chunk.guide_version, chunk.active,
    1 - (chunk.embedding <=> query_embedding) as similarity
  from public.knowledge_chunks chunk
  join public.sources source on source.id = chunk.source_id
  where chunk.active
    and source.status = 'active'
    and source.rights_status <> 'pending'
    and chunk.embedding is not null
    and (filter_kind is null or chunk.kind = filter_kind)
    and (filter_assessment is null or chunk.assessment_type = filter_assessment or chunk.assessment_type is null)
    and 1 - (chunk.embedding <=> query_embedding) >= match_threshold
  order by chunk.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 20);
$$;

revoke all on function public.match_knowledge_chunks(vector, integer, double precision, text, text) from public, anon, authenticated;
grant execute on function public.match_knowledge_chunks(vector, integer, double precision, text, text) to service_role;
