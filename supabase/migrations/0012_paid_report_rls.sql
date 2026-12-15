-- 付费报告 RLS 收紧：完整 report_json 不再允许所有者经 PostgREST 直接读取。
-- 所有者保留安全列（状态、分数、时间线）用于列表与进度展示；
-- 完整报告只经服务端授权接口（requireReportAccess + service role）返回。
-- 列级授权为显式清单：未来新增列默认对客户端隐藏。
revoke select on public.reports from anon, authenticated;
grant select (id, revision_id, user_id, status, model, guide_version, total_score, max_score, error, created_at, completed_at, source_task_id)
  on public.reports to authenticated;
