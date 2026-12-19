import { z } from 'zod';
import type { Citation, KnowledgeChunk } from '@/lib/knowledge/types';
import type { CriterionReport, GradingReport } from '@/lib/grading/schema';

export const qaInputSchema = z.object({
  userId: z.string().min(1),
  conversationId: z.string().uuid().optional(),
  question: z.string().trim().min(2).max(1_000),
  clientRequestId: z.string().trim().min(1).max(200).optional(),
});

const qaThinkingSchema = z.array(z.string().trim().min(8).max(180)).max(4).catch([]);

export const qaCandidateSchema = z.object({
  thinking: qaThinkingSchema.optional().default([]),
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

export type QaCandidate = z.infer<typeof qaCandidateSchema>;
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
  thinking?: string[];
  claims: Array<{ text: string; citations: Citation[] }>;
  paragraphFeedback?: ParagraphFeedback | null;
  usage?: QaUsage;
  conversationId: string;
  messageId: string;
}
