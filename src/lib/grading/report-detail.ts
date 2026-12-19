import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { RevisionHistoryItem } from '@/components/revision-history';
import {
  listFullAccessReportIds,
  ReportAccessError,
  requireReportAccess,
} from '@/lib/entitlements/service';
import { gradingInputSchema, type GradingInput, type GradingReport } from './schema';

export interface ReportComparison {
  previousReportId: string;
  previousRevisionNumber: number;
  previous: {
    report: GradingReport;
    gradingInput: GradingInput;
  };
}

export interface ReportDetail {
  id: string;
  status: 'pending' | 'complete' | 'failed';
  error: string | null;
  report: GradingReport | null;
  title: string;
  revisionId: string;
  gradingInput: GradingInput | null;
  history: RevisionHistoryItem[];
  comparison: ReportComparison | null;
}

interface ReportRow {
  id: string;
  user_id: string;
  status: 'pending' | 'complete' | 'failed';
  error: string | null;
  report: GradingReport | null;
  essay_revisions: {
    id: string;
    essay_id: string;
    user_id: string;
    revision_number: number;
    input: unknown;
    essays: { title: string } | null;
  } | null;
}

interface HistoryRevisionRow {
  id: string;
  essay_id: string;
  user_id: string;
  revision_number: number;
  reports: Array<{
    id: string;
    user_id: string;
    status: string;
    total_score: number;
    max_score: number;
    created_at: string;
  }> | null;
}

interface HistoryCandidate extends RevisionHistoryItem {
  revisionId: string;
}

const storedEvidenceSchema = z.object({ paragraph: z.number().int().positive(), excerpt: z.string() });
const storedCitationSchema = z.object({
  chunkId: z.string(), sourceId: z.string(), title: z.string(),
  pageStart: z.number(), pageEnd: z.number(), excerpt: z.string(),
  kind: z.enum(['official_rubric', 'official_guide', 'textbook', 'sample']),
});
export const storedReportSchema = z.object({
  userId: z.string(),
  assessmentType: z.enum(['paper1', 'paper2']),
  level: z.enum(['SL', 'HL']),
  totalScore: z.number().int().nonnegative(),
  maxScore: z.number().int().positive(),
  responses: z.array(z.object({
    responseIndex: z.number().int().nonnegative(),
    score: z.number().int().nonnegative(),
    maxScore: z.number().int().positive(),
    criteria: z.array(z.object({
      criterion: z.enum(['A', 'B', 'C', 'D']),
      score: z.number().int().nonnegative(),
      maxScore: z.number().int().positive(),
      reason: z.string().trim().min(1),
      strengths: z.array(z.string()),
      citations: z.array(storedCitationSchema),
      sourceEvidence: storedEvidenceSchema.optional(),
      essayEvidence: storedEvidenceSchema,
    })).length(4),
  })).min(1),
  suggestions: z.array(z.object({
    responseIndex: z.number().int().nonnegative(),
    paragraph: z.number().int().positive(),
    problem: z.string().trim().min(1),
    action: z.string().trim().min(1),
    sourceEvidence: storedEvidenceSchema.optional(),
    essayEvidence: storedEvidenceSchema.optional(),
  })),
  nextTime: z.string().trim().min(1),
});

async function loadComparison(
  admin: SupabaseClient,
  userId: string,
  current: ReportRow,
  candidates: HistoryCandidate[],
): Promise<ReportComparison | null> {
  if (current.status !== 'complete') return null;
  const previous = candidates.filter((item) => item.revisionNumber < current.essay_revisions!.revision_number).at(-1);
  if (!previous) return null;

  try {
    await requireReportAccess(userId, previous.id, admin);
  } catch (error) {
    if (error instanceof ReportAccessError) return null;
    throw error;
  }

  const { data, error } = await admin.from('reports')
    .select('id,user_id,status,report,essay_revisions!inner(id,essay_id,user_id,revision_number,input)')
    .eq('id', previous.id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const row = data as unknown as ReportRow | null;
  const revision = row?.essay_revisions;
  if (!row || !revision || row.id !== previous.id || row.user_id !== userId || row.status !== 'complete') return null;
  if (revision.id !== previous.revisionId || revision.user_id !== userId) return null;
  if (revision.essay_id !== current.essay_revisions!.essay_id || revision.revision_number !== previous.revisionNumber) return null;

  const gradingInput = gradingInputSchema.safeParse(revision.input);
  const report = storedReportSchema.safeParse(row.report);
  if (!gradingInput.success || !report.success || report.data.userId !== userId) return null;
  if (report.data.assessmentType !== gradingInput.data.assessmentType || report.data.level !== gradingInput.data.level) return null;
  return {
    previousReportId: previous.id,
    previousRevisionNumber: previous.revisionNumber,
    previous: { report: report.data, gradingInput: gradingInput.data },
  };
}

// 报告详情统一入口：报告页与对话内报告卡共用同一服务端装配，保证两处上下文一致。
export async function getOwnedReportDetail(
  admin: SupabaseClient,
  userId: string,
  reportId: string,
): Promise<ReportDetail | null> {
  const { data, error } = await admin.from('reports')
    .select('id,user_id,status,error,report,essay_revisions!inner(id,essay_id,user_id,revision_number,input,essays!inner(title))')
    .eq('id', reportId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const row = data as unknown as ReportRow | null;
  if (!row?.essay_revisions || row.user_id !== userId || row.essay_revisions.user_id !== userId) return null;

  const { data: revisions, error: historyError } = await admin.from('essay_revisions')
    .select('id,essay_id,user_id,revision_number,reports(id,user_id,status,total_score,max_score,created_at)')
    .eq('essay_id', row.essay_revisions.essay_id).eq('user_id', userId)
    .order('revision_number', { ascending: true });
  if (historyError) throw historyError;

  const eligible = ((revisions ?? []) as unknown as HistoryRevisionRow[]).flatMap((revision) => {
    if (revision.user_id !== userId || revision.essay_id !== row.essay_revisions!.essay_id) return [];
    return (revision.reports ?? []).flatMap((report) => {
      if (report.user_id !== userId || report.status !== 'complete') return [];
      return [{
        revisionId: revision.id,
        id: report.id,
        revisionNumber: revision.revision_number,
        totalScore: report.total_score,
        maxScore: report.max_score,
        createdAt: report.created_at,
      }];
    });
  });
  const fullAccessIds = await listFullAccessReportIds(admin, userId, eligible.map((item) => item.id));
  const historyCandidates = eligible.filter((item) => fullAccessIds.has(item.id)).sort((left, right) =>
    left.revisionNumber - right.revisionNumber
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id));
  const comparison = await loadComparison(admin, userId, row, historyCandidates);
  const history = historyCandidates.map((item) => ({
    id: item.id,
    revisionNumber: item.revisionNumber,
    totalScore: item.totalScore,
    maxScore: item.maxScore,
    createdAt: item.createdAt,
  }));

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
    comparison,
  };
}
