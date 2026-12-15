-- 切换 embedding 模型至 BAAI/bge-m3（1024 维，硅基流动）：
-- 重建向量列与匹配函数。本地库数据量小，重建成本可忽略；生产环境请择低峰执行。

alter table public.knowledge_chunks drop column embedding;
alter table public.knowledge_chunks add column embedding vector(1024);

drop index if exists public.knowledge_chunks_embedding;
create index knowledge_chunks_embedding on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

drop function public.match_knowledge_chunks(vector(1536), integer, double precision, text, text);

create or replace function public.match_knowledge_chunks(
  query_embedding vector(1024),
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
