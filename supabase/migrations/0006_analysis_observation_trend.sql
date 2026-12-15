-- 跨作文分析：逐维度观察关联固定快照稿件，并记录变化趋势，
-- 支撑快照归属与"已改善 / 持续 / 新问题"的确定性汇总。
-- 纯增量：只新增可空列，不改动既有列语义与约束。

alter table public.essay_observations
  add column revision_id uuid references public.essay_revisions(id) on delete set null,
  add column trend text check (trend in ('improved', 'persistent', 'new'));

create index essay_observations_task_revision on public.essay_observations (task_id, revision_id);
