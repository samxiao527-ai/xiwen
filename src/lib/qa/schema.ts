import { z } from 'zod';
import type { Citation, KnowledgeChunk } from '@/lib/knowledge/types';
import type { CriterionReport, GradingReport } from '@/lib/grading/schema';
import { qaRetrievalPlanSchema } from './retrieval-plan';
import type { QaPresentation } from './presentation';

export const qaInputSchema = z.object({
  userId: z.string().min(1),
  conversationId: z.string().uuid().optional(),
  question: z.string().trim().min(2).max(1_000),
  clientRequestId: z.string().trim().min(1).max(200).optional(),
  retrievalPlan: qaRetrievalPlanSchema.optional(),
});

export const qaCandidateSchema = z.object({
  claims: z.array(z.object({
    text: z.string().trim().min(1).max(1_500),
    citationIds: z.array(z.string()).max(3).default([]),
  })).min(1).max(6),
  paragraphFeedback: z.object({
    strength: z.string().trim().min(1).max(500),
    issues: z.array(z.string().trim().min(1).max(500)).min(1).max(3),
    nextStep: z.string().trim().min(1).max(500),
  }).nullish(),
});

/** 普通答疑/报告追问使用的显式层级输出：结论摘要 + 按需要点 + 分节内容块。 */
export const qaStatementSchema = z.object({
  text: z.string().trim().min(1).max(1_500),
  citationIds: z.array(z.string()).max(3).default([]),
});

// 模型走 JSON schema 兼容模式时偶尔会把要点/内容块写成纯字符串；
// 生成输出契约同时接受字符串，服务层再按无引用的一条 statement 归一化。
export const qaStatementModelSchema = z.union([
  qaStatementSchema,
  z.string().trim().min(1).max(1_500),
]);

export const qaStructuredSectionSchema = z.object({
  heading: z.string().trim().min(1).max(60),
  blocks: z.array(qaStatementModelSchema).min(1).max(4),
});

export const qaStructuredCandidateSchema = z.object({
  summary: qaStatementModelSchema,
  keyPoints: z.array(qaStatementModelSchema).max(4).default([]),
  sections: z.array(qaStructuredSectionSchema).min(1).max(5),
});

export type QaCandidate = z.infer<typeof qaCandidateSchema>;
export type QaStructuredCandidate = z.infer<typeof qaStructuredCandidateSchema>;
export type ParagraphFeedback = NonNullable<QaCandidate['paragraphFeedback']>;

export type QaKnowledgeSearch = (input: {
  query: string;
  includeSamples?: boolean;
  assessmentType?: 'paper1' | 'paper2';
  limit?: number;
}) => Promise<{ knowledge: KnowledgeChunk[]; samples: KnowledgeChunk[] }>;

export interface QaUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  costCny: number | null;
  pricingStatus: 'priced' | 'unknown' | 'not_applicable';
  untrackedComponents: Array<'ocr' | 'retrieval' | 'retry'>;
}

export interface QaModelGeneration {
  candidate: unknown;
  usage: { inputTokens?: number | null; outputTokens?: number | null };
}

// 报告内追问上下文：只能由服务端在 requireReportAccess 通过后装配，客户端无法注入。
export interface ReportFollowupContext {
  title: string;
  essayText: string;
  report: unknown;
}

// Paper 1 反思只携带服务端选定的当前应答与至多一个报告锚点。
export interface ReportReflectionContext {
  sourceText: string;
  guidingQuestion: string;
  content: string;
  criterion?: CriterionReport;
  suggestion?: GradingReport['suggestions'][number];
}

export interface QaResult {
  kind: 'answer' | 'refusal';
  message: string;
  claims: Array<{ text: string; citations: Citation[] }>;
  paragraphFeedback?: ParagraphFeedback | null;
  presentation?: QaPresentation;
  usage?: QaUsage;
  conversationId: string;
  messageId: string;
}
