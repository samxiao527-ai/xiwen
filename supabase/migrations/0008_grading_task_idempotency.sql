-- Fix：批改任务单元 0/1 的崩溃窗口幂等。
-- essay_revisions/reports 已写入但 tasks.saveProgress 失败时，单元重跑必须读回已存在行，
-- 不得重复建稿/建报告。纯增量：只新增可空列与部分唯一索引，不影响无任务来源的数据。
alter table public.essay_revisions
  add column source_task_id uuid references public.tasks(id) on delete set null;

alter table public.reports
  add column source_task_id uuid references public.tasks(id) on delete set null;

create unique index if not exists essay_revisions_user_source_task
  on public.essay_revisions (user_id, source_task_id)
  where source_task_id is not null;

create unique index if not exists reports_user_source_task
  on public.reports (user_id, source_task_id)
  where source_task_id is not null;
