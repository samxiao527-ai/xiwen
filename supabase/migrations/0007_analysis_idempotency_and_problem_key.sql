-- Fix round 1：跨作文分析持久化幂等与共同问题键。
-- 纯增量：只新增可空列与唯一索引，不改动既有列语义与约束。

-- 逐篇观察携带稳定问题键与解释/下一步修改，共同问题按问题键归组而非只按维度。
alter table public.essay_observations
  add column problem_key text,
  add column explanation text,
  add column action text;

-- 分析记忆记录来源任务，供崩溃重跑幂等读回（部分唯一索引，不影响无任务来源的记忆）。
alter table public.learning_memories
  add column source_task_id uuid references public.tasks(id) on delete set null;

-- saveProgress 失败后的单元重跑不得产生重复快照、观察与记忆。
create unique index if not exists analysis_task_revisions_task_revision
  on public.analysis_task_revisions (task_id, revision_id);
create unique index if not exists essay_observations_task_revision_dimension
  on public.essay_observations (task_id, revision_id, dimension);
create unique index if not exists learning_memories_user_source_task
  on public.learning_memories (user_id, source_task_id)
  where source_task_id is not null;
