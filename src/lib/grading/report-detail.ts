import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RevisionHistoryItem } from '@/components/revision-history';
import { gradingInputSchema, type GradingInput, type GradingReport } from './schema';

export interface ReportDetail {
  id: string;
  status: 'pending' | 'complete' | 'failed';
  error: string | null;
  report: GradingReport | null;
  title: string;
  revisionId: string;
  gradingInput: GradingInput | null;
  history: RevisionHistoryItem[];
}

interface ReportRow {
  id: string;
  status: 'pending' | 'complete' | 'failed';
  error: string | null;
  report: GradingReport | null;
  essay_revisions: { id: string; essay_id: string; input: unknown; essays: { title: string } | null } | null;
}

// 报告详情统一入口：报告页与对话内报告卡共用同一服务端装配，保证两处上下文一致。
export async function getOwnedReportDetail(
  admin: SupabaseClient,
  userId: string,
  reportId: string,
): Promise<ReportDetail | null> {
  const { data, error } = await admin.from('reports')
    .select('id,status,error,report,essay_revisions!inner(id,essay_id,input,essays!inner(title))')
    .eq('id', reportId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const row = data as unknown as ReportRow | null;
  if (!row?.essay_revisions) return null;

  const { data: revisions, error: historyError } = await admin.from('essay_revisions')
    .select('revision_number,reports(id,status,total_score,max_score,created_at)')
    .eq('essay_id', row.essay_revisions.essay_id).eq('user_id', userId)
    .order('revision_number', { ascending: true });
  if (historyError) throw historyError;
  const history = (revisions ?? []).flatMap((revision) => {
    const reports = (revision.reports ?? []) as Array<{ id: string; status: string; total_score: number; max_score: number; created_at: string }>;
    return reports.filter((report) => report.status === 'complete').map((report) => ({
      id: report.id,
      revisionNumber: revision.revision_number,
      totalScore: report.total_score,
      maxScore: report.max_score,
      createdAt: report.created_at,
    }));
  });

  const parsedInput = row.status === 'complete'
    ? gradingInputSchema.safeParse(row.essay_revisions.input)
    : null;

  return {
    id: row.id,
    status: row.status,
    error: row.error,
    // 只有 complete 报告才返回完整内容；失败/进行中报告即使残留 report 列也不外泄。
    report: row.status === 'complete' ? row.report : null,
    title: row.essay_revisions.essays?.title ?? '未命名作文',
    revisionId: row.essay_revisions.id,
    gradingInput: parsedInput?.success ? parsedInput.data : null,
    history,
  };
}
