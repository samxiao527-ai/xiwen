import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface ReportSummary {
  id: string;
  title: string;
  assessmentType: 'paper1' | 'paper2';
  level: 'SL' | 'HL';
  createdAt: string;
  status: 'pending' | 'complete' | 'failed';
}

interface ReportListRow {
  id: string;
  status: ReportSummary['status'];
  created_at: string;
  essay_revisions: {
    essays: {
      title: string;
      assessment_type: ReportSummary['assessmentType'];
      level: ReportSummary['level'];
    } | null;
  } | null;
}

// 只查询列表所需字段，不把报告内容或可能未解锁的分数写入 SSR。
export async function listOwnedReports(client: SupabaseClient, userId: string): Promise<ReportSummary[]> {
  const { data, error } = await client.from('reports')
    .select('id,status,created_at,essay_revisions!inner(essays!inner(title,assessment_type,level))')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return ((data ?? []) as unknown as ReportListRow[]).map((row) => ({
    id: row.id,
    title: row.essay_revisions?.essays?.title ?? '未命名作文',
    assessmentType: row.essay_revisions?.essays?.assessment_type ?? 'paper1',
    level: row.essay_revisions?.essays?.level ?? 'SL',
    createdAt: row.created_at,
    status: row.status,
  }));
}
