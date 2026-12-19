import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { listReflectionTurnsForAuthorizedReports } from '@/lib/chat/service';
import { storedReportSchema } from '@/lib/grading/report-detail';
import { gradingInputSchema, type GradingInput, type GradingReport } from '@/lib/grading/schema';
import { listPrivateDrafts } from '@/lib/profile/service';
import { formatPortfolioDate, formatPortfolioDateKey } from './date';
import type {
  PortfolioItem,
  PortfolioReflectionTurn,
  PortfolioSearchField,
} from './types';

const MAX_UNLOCKED_REPORTS = 50;

type PortfolioReport = GradingReport;

interface EssayFields {
  id: string;
  user_id: string;
  title: string;
  course: string;
  level: 'SL' | 'HL';
  assessment_type: 'paper1' | 'paper2';
}

interface DraftRevisionRow {
  id: string;
  essay_id: string;
  user_id: string;
  revision_number: number;
  origin: string;
  created_at: string;
  input: unknown;
  essays: EssayFields | null;
}

interface ReportRow {
  id: string;
  user_id: string;
  status: string;
  created_at: string;
  report: unknown;
  essay_revisions: {
    id: string;
    essay_id: string;
    user_id: string;
    revision_number: number;
    input: unknown;
    essays: EssayFields | null;
  } | null;
}

interface DraftCandidate {
  kind: 'draft';
  essayId: string;
  revisionId: string;
  title: string;
  assessmentType: 'paper1' | 'paper2';
  level: 'SL' | 'HL';
  revisionNumber: number;
  input: GradingInput;
  savedDraftAt: string;
}

interface ReportCandidate {
  kind: 'report';
  essayId: string;
  revisionId: string;
  title: string;
  assessmentType: 'paper1' | 'paper2';
  level: 'SL' | 'HL';
  revisionNumber: number;
  input: GradingInput;
  reportId: string;
  reportCreatedAt: string;
  feedback: PortfolioReport;
}

function ownedEssay(
  essay: EssayFields | null,
  essayId: string,
  userId: string,
  input: GradingInput,
) {
  return essay
    && essay.id === essayId
    && essay.user_id === userId
    && essay.assessment_type === input.assessmentType
    && essay.level === input.level;
}

function completeReportMatchesInput(report: PortfolioReport, input: GradingInput) {
  const expectedResponses = input.assessmentType === 'paper1' ? input.responses.length : 1;
  if (report.responses.length !== expectedResponses) return false;
  const responsesValid = report.responses.every((response, index) =>
    response.responseIndex === index
    && new Set(response.criteria.map((criterion) => criterion.criterion)).size === 4);
  return responsesValid
    && report.suggestions.every((suggestion) => suggestion.responseIndex < expectedResponses);
}

function inputFields(input: GradingInput): PortfolioSearchField[] {
  if (input.assessmentType === 'paper2') {
    return [
      { id: 'paper2-question', label: 'Paper 2 题目', text: input.question },
      { id: 'paper2-works', label: 'Paper 2 作品', text: input.works.join(' × ') },
      { id: 'paper2-content', label: '学生稿', text: input.content },
    ];
  }
  return input.responses.flatMap((response, index) => [
    { id: `paper1-source-${index}`, label: `Paper 1 原文 ${index + 1}`, text: response.sourceText },
    { id: `paper1-guiding-${index}`, label: `Paper 1 引导题 ${index + 1}`, text: response.guidingQuestion },
    { id: `paper1-content-${index}`, label: `学生稿 ${index + 1}`, text: response.content },
  ]);
}

function feedbackFields(reports: ReportCandidate[]): PortfolioSearchField[] {
  return reports.flatMap((report) => {
    const responseFields = report.feedback.responses.flatMap((response, responseIndex) =>
      response.criteria.flatMap((criterion) => [
        {
          id: `${report.reportId}:criterion:${responseIndex}:${criterion.criterion}`,
          label: `反馈 · 标准 ${criterion.criterion} 评语`,
          text: criterion.reason,
        },
        ...criterion.strengths.map((strength, index) => ({
          id: `${report.reportId}:strength:${responseIndex}:${criterion.criterion}:${index}`,
          label: `反馈 · 标准 ${criterion.criterion} 优点`,
          text: strength,
        })),
      ]));
    const suggestionFields = report.feedback.suggestions.flatMap((suggestion, index) => [
      {
        id: `${report.reportId}:suggestion-problem:${index}`,
        label: '反馈 · 修改建议',
        text: suggestion.problem,
      },
      {
        id: `${report.reportId}:suggestion-action:${index}`,
        label: '反馈 · 修改行动',
        text: suggestion.action,
      },
    ]);
    return [
      ...responseFields,
      ...suggestionFields,
      { id: `${report.reportId}:next-time`, label: '反馈 · 下次尝试', text: report.feedback.nextTime },
    ];
  });
}

function reflectionFields(turns: PortfolioReflectionTurn[]): PortfolioSearchField[] {
  return turns.flatMap((turn) => [
    {
      id: `${turn.assistantMessageId}:question`,
      label: '学习解读 · 我的问题',
      text: turn.question,
    },
    {
      id: `${turn.assistantMessageId}:answer`,
      label: '学习解读 · AI 回应',
      text: turn.answer,
    },
  ]);
}

function newest(left: string, right: string | null) {
  if (!right) return left;
  return Date.parse(right) > Date.parse(left) ? right : left;
}

function makeItem(
  draft: DraftCandidate | undefined,
  reports: ReportCandidate[],
  turns: PortfolioReflectionTurn[],
): PortfolioItem {
  const orderedReports = [...reports].sort((left, right) =>
    right.reportCreatedAt.localeCompare(left.reportCreatedAt)
    || right.reportId.localeCompare(left.reportId));
  const primary = orderedReports[0];
  const base = draft ?? primary;
  const savedDraftAt = draft?.savedDraftAt ?? null;
  const reportCreatedAt = primary?.reportCreatedAt ?? null;
  const updatedAt = newest(savedDraftAt ?? reportCreatedAt ?? '', savedDraftAt ? reportCreatedAt : null);
  const displayDate = formatPortfolioDate(updatedAt);
  const displayDateKey = formatPortfolioDateKey(updatedAt);
  const inputSearchFields = inputFields(base.input);
  const feedbackSearchFields = feedbackFields(orderedReports);
  const reflectionTurns = [...turns].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt)
    || left.assistantMessageId.localeCompare(right.assistantMessageId));
  const reflectionSearchFields = reflectionFields(reflectionTurns);
  return {
    title: base.title,
    essayId: base.essayId,
    revisionId: base.revisionId,
    reportId: primary?.reportId ?? null,
    unlockedReportIds: orderedReports.map((report) => report.reportId),
    assessmentType: base.assessmentType,
    level: base.level,
    revisionNumber: base.revisionNumber,
    updatedAt,
    displayDate,
    savedDraftAt,
    reportCreatedAt,
    sources: draft ? (primary ? ['saved_draft', 'report'] : ['saved_draft']) : ['report'],
    inputText: inputSearchFields.map((field) => field.text).join('\n'),
    feedbackText: feedbackSearchFields.map((field) => field.text).join('\n'),
    reflectionTurns,
    searchFields: [
      { id: 'title', label: '标题', text: base.title },
      ...inputSearchFields,
      ...feedbackSearchFields,
      ...reflectionSearchFields,
      {
        id: 'updated-at',
        label: '更新时间',
        text: `${displayDateKey} ${displayDate}`,
      },
    ],
  };
}

export async function loadLearnerPortfolio(
  admin: SupabaseClient,
  userId: string,
): Promise<PortfolioItem[]> {
  const draftGroups = await listPrivateDrafts(admin, userId);
  const draftSummaries = new Map(draftGroups.flatMap((group) =>
    group.revisions.map((revision) => [revision.revisionId, { group, revision }] as const)));
  const draftsByRevision = new Map<string, DraftCandidate>();

  if (draftSummaries.size > 0) {
    const { data, error } = await admin.from('essay_revisions')
      .select('id,essay_id,user_id,revision_number,origin,created_at,input,essays!inner(id,user_id,title,course,level,assessment_type)')
      .eq('user_id', userId).eq('origin', 'saved_draft')
      .eq('essays.user_id', userId)
      .in('id', [...draftSummaries.keys()]);
    if (error) throw error;
    for (const row of (data ?? []) as unknown as DraftRevisionRow[]) {
      const summary = draftSummaries.get(row.id);
      if (!summary || row.user_id !== userId || row.origin !== 'saved_draft'
        || summary.group.essayId !== row.essay_id || row.essay_id.length === 0) continue;
      const parsedInput = gradingInputSchema.safeParse(row.input);
      if (!parsedInput.success || !ownedEssay(row.essays, row.essay_id, userId, parsedInput.data)) continue;
      draftsByRevision.set(row.id, {
        kind: 'draft', essayId: row.essay_id, revisionId: row.id, title: row.essays!.title,
        assessmentType: parsedInput.data.assessmentType, level: parsedInput.data.level,
        revisionNumber: row.revision_number, input: parsedInput.data, savedDraftAt: row.created_at,
      });
    }
  }

  const reportsByRevision = new Map<string, ReportCandidate[]>();
  const validReportIds: string[] = [];
  const seenReportIds = new Set<string>();
  // 上限只作用于完整有效的已授权报告。预占记录按固定顺序分页，
  // 避免 pending/failed/malformed 占用名额，也避免一次拉取全部历史预占。
  for (let offset = 0; validReportIds.length < MAX_UNLOCKED_REPORTS; offset += MAX_UNLOCKED_REPORTS) {
    const { data: reservationRows, error: reservationError } = await admin.from('report_credit_reservations')
      .select('id,report_id,created_at').eq('user_id', userId)
      .in('status', ['reserved', 'committed']).not('report_id', 'is', null)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + MAX_UNLOCKED_REPORTS - 1);
    if (reservationError) throw reservationError;
    const rows = (reservationRows ?? []) as Array<{ report_id: string | null }>;
    const pageReportIds: string[] = [];
    for (const row of rows) {
      if (!row.report_id || seenReportIds.has(row.report_id)) continue;
      seenReportIds.add(row.report_id);
      pageReportIds.push(row.report_id);
    }

    if (pageReportIds.length > 0) {
      const { data: reportRows, error: reportError } = await admin.from('reports')
        .select('id,user_id,status,created_at,report,essay_revisions!inner(id,essay_id,user_id,revision_number,input,essays!inner(id,user_id,title,course,level,assessment_type))')
        .in('id', pageReportIds).eq('user_id', userId).eq('status', 'complete')
        .eq('essay_revisions.user_id', userId).eq('essay_revisions.essays.user_id', userId);
      if (reportError) throw reportError;
      const candidatesById = new Map<string, ReportCandidate>();
      for (const row of (reportRows ?? []) as unknown as ReportRow[]) {
        const revision = row.essay_revisions;
        if (!revision || row.user_id !== userId || row.status !== 'complete'
          || !seenReportIds.has(row.id) || revision.user_id !== userId) continue;
        const parsedInput = gradingInputSchema.safeParse(revision.input);
        const parsedReport = storedReportSchema.safeParse(row.report);
        if (!parsedInput.success || !parsedReport.success
          || parsedReport.data.userId !== userId
          || parsedReport.data.assessmentType !== parsedInput.data.assessmentType
          || parsedReport.data.level !== parsedInput.data.level
          || !completeReportMatchesInput(parsedReport.data, parsedInput.data)
          || !ownedEssay(revision.essays, revision.essay_id, userId, parsedInput.data)) continue;
        const draft = draftsByRevision.get(revision.id);
        if (draft && draft.essayId !== revision.essay_id) continue;
        candidatesById.set(row.id, {
          kind: 'report', essayId: revision.essay_id, revisionId: revision.id,
          title: revision.essays!.title, assessmentType: parsedInput.data.assessmentType,
          level: parsedInput.data.level, revisionNumber: revision.revision_number,
          input: parsedInput.data, reportId: row.id, reportCreatedAt: row.created_at,
          feedback: parsedReport.data,
        });
      }
      // 以预占顺序而非数据库未保证的 IN 查询返回顺序截断，结果可重复。
      for (const reportId of pageReportIds) {
        const candidate = candidatesById.get(reportId);
        if (!candidate) continue;
        reportsByRevision.set(candidate.revisionId, [
          ...(reportsByRevision.get(candidate.revisionId) ?? []), candidate,
        ]);
        validReportIds.push(reportId);
        if (validReportIds.length === MAX_UNLOCKED_REPORTS) break;
      }
    }
    if (rows.length < MAX_UNLOCKED_REPORTS) break;
  }

  if (validReportIds.length === 0) {
    return [...draftsByRevision.values()]
      .map((draft) => makeItem(draft, [], []))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.revisionId.localeCompare(left.revisionId));
  }

  const turns = await listReflectionTurnsForAuthorizedReports(admin, userId, validReportIds);
  const turnsByReport = new Map<string, PortfolioReflectionTurn[]>();
  for (const turn of turns) {
    turnsByReport.set(turn.reportId, [...(turnsByReport.get(turn.reportId) ?? []), turn]);
  }
  const revisionIds = new Set([...draftsByRevision.keys(), ...reportsByRevision.keys()]);
  return [...revisionIds].flatMap((revisionId) => {
    const draft = draftsByRevision.get(revisionId);
    const reports = reportsByRevision.get(revisionId) ?? [];
    if (!draft && reports.length === 0) return [];
    const reportTurns = reports.flatMap((report) => turnsByReport.get(report.reportId) ?? []);
    return [makeItem(draft, reports, reportTurns)];
  }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.revisionId.localeCompare(left.revisionId));
}
