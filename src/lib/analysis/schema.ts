import { z } from 'zod';
import { isoDateTimeSchema } from '@/lib/memory/schema';
import type { AssessmentType, Level } from '@/lib/domain';

export const OBSERVATION_DIMENSIONS = ['argumentation', 'structure', 'textual_evidence', 'analysis', 'language'] as const;
export type ObservationDimension = (typeof OBSERVATION_DIMENSIONS)[number];

export const OBSERVATION_TRENDS = ['improved', 'persistent', 'new'] as const;
export type ObservationTrend = (typeof OBSERVATION_TRENDS)[number];

export const REVISION_ORIGINS = ['submitted', 'saved_draft'] as const;
export type RevisionOrigin = (typeof REVISION_ORIGINS)[number];

export const observationEvidenceSchema = z.object({
  paragraph: z.number().int().positive('段落号必须为正整数'),
  excerpt: z.string().trim().min(1, '引用不能为空').max(300, '引用过长'),
});
export type ObservationEvidence = z.infer<typeof observationEvidenceSchema>;

export const aiObservationEntrySchema = z.object({
  dimension: z.enum(OBSERVATION_DIMENSIONS),
  observation: z.string().trim().min(1, '观察不能为空').max(2_000, '观察过长'),
  trend: z.enum(OBSERVATION_TRENDS).optional(),
  problemKey: z.string().trim().min(1).max(80, '问题键过长').optional(),
  explanation: z.string().trim().min(1).max(1_000, '解释过长').optional(),
  action: z.string().trim().min(1).max(1_000, '下一步修改过长').optional(),
  evidence: z.array(observationEvidenceSchema).min(1, '每条观察必须有原文证据').max(5),
});

export const aiEssayObservationSchema = z.object({
  entries: z.array(aiObservationEntrySchema).max(6, '观察条目过多'),
});
export type AiEssayObservation = z.infer<typeof aiEssayObservationSchema>;

export const analysisScopeRequestSchema = z.object({
  timeRange: z.object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
  }).optional(),
  days: z.number().int().min(1, '天数至少为 1').max(366, '天数过长').optional(),
  paperType: z.enum(['paper1', 'paper2']).optional(),
  works: z.array(z.string().trim().min(1)).max(10).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  includeSavedDrafts: z.boolean().optional(),
  revisions: z.enum(['latest', 'all']).optional(),
  timeZone: z.string().trim().min(1).optional(),
  // 服务端契约字段：范围确认时由聊天协调器写入，固定本次分析的稿件集合与锚点时间。
  // 聊天槽位/模型输出无法注入（未知字段被剥离）；直接任务 API 也只能圈定本人作文。
  asOf: isoDateTimeSchema.optional(),
  expectedRevisionIds: z.array(z.string().uuid('稿件标识格式不正确')).max(1_000, '稿件标识过多').optional(),
}).superRefine((value, context) => {
  if (value.timeRange && value.days !== undefined) {
    context.addIssue({ code: 'custom', message: '明确起止日期与最近天数只能二选一', path: ['days'] });
  }
  if (value.timeRange && Date.parse(value.timeRange.from) > Date.parse(value.timeRange.to)) {
    context.addIssue({ code: 'custom', message: '时间范围开始不能晚于结束', path: ['timeRange', 'from'] });
  }
  if (value.works && value.works.length > 0 && value.paperType && value.paperType !== 'paper2') {
    context.addIssue({ code: 'custom', message: '作品筛选只适用于 Paper 2', path: ['works'] });
  }
});
export type AnalysisScopeRequest = z.infer<typeof analysisScopeRequestSchema>;

export function parseAnalysisScopeRequest(raw: unknown): AnalysisScopeRequest {
  return analysisScopeRequestSchema.parse(raw ?? {});
}

export interface AnalysisScope {
  from: string;
  to: string;
  fromDate: string;
  toDate: string;
  days: number | null;
  paperType: AssessmentType | null;
  works: string[] | null;
  limit: number | null;
  includeSavedDrafts: boolean;
  revisions: 'latest' | 'all';
}

export interface AnalysisSnapshotItem {
  essayId: string;
  revisionId: string;
  revisionNumber: number;
  title: string;
  assessmentType: AssessmentType;
  level: Level;
  origin: RevisionOrigin;
  savedAt: string;
  studentContent: string;
  question: string | null;
  works: [string, string] | null;
  sourceText: string | null;
  guidingQuestion: string | null;
}

export interface EssayObservationRecord {
  essayId: string;
  revisionId: string;
  dimension: ObservationDimension;
  observation: string;
  evidence: ObservationEvidence[];
  trend: ObservationTrend | null;
  problemKey: string | null;
  explanation: string | null;
  action: string | null;
  verified: boolean;
}

export interface AnalysisReadingListItem {
  essayId: string;
  revisionId: string;
  revisionNumber: number;
  title: string;
  assessmentType: AssessmentType;
  level: Level;
  origin: RevisionOrigin;
  savedAt: string;
}

export interface AnalysisIssueEvidence {
  essayId: string;
  revisionId: string;
  title: string;
  paragraph: number;
  excerpt: string;
}

export interface AnalysisIssue {
  dimension: ObservationDimension;
  problemKey: string | null;
  observation: string;
  explanation: string | null;
  nextAction: string | null;
  coveredEssayIds: string[];
  coverage: { count: number; total: number };
  evidence: AnalysisIssueEvidence[];
  exceptions: Array<{ essayId: string; title: string }>;
}

export interface AnalysisTrendItem {
  dimension: ObservationDimension;
  essayId: string;
  revisionId: string;
  title: string;
  observation: string;
  trend: ObservationTrend;
  evidence: ObservationEvidence[];
}

export interface AnalysisCoverage {
  dimension: ObservationDimension;
  essayCount: number;
  totalEssays: number;
}

export interface AnalysisResult {
  kind: 'cross_essay_analysis';
  asOf: string;
  fromDate: string;
  toDate: string;
  readingList: AnalysisReadingListItem[];
  coverage: AnalysisCoverage[];
  commonIssues: AnalysisIssue[];
  improved: AnalysisTrendItem[];
  persistent: AnalysisTrendItem[];
  emerging: AnalysisTrendItem[];
  incomplete: string[];
  complete: boolean;
}
