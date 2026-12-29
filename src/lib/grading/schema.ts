import { z } from 'zod';
import { expectedPaper1Responses, type AssessmentType, type Level } from '@/lib/domain';
import type { Citation } from '@/lib/knowledge/types';
import { isImageMaterial, materialRefSchema, type MaterialRef } from './materials';

const common = {
  course: z.literal('language_literature'),
  level: z.enum(['SL', 'HL']),
  essayId: z.string().uuid().optional(),
};

const paper1ResponseSchema = z.object({
  sourceText: z.string().trim().max(30_000),
  guidingQuestion: z.string().trim().max(2_000),
  content: z.string().trim().max(30_000),
  // 可选的原件引用：旧草稿、旧报告与对话交接没有这些字段。
  sourceFile: materialRefSchema.optional(),
  guidingFile: materialRefSchema.optional(),
  contentFile: materialRefSchema.optional(),
}).superRefine((value, context) => {
  // 只有被分析原文图片可直接交给视觉模型；学生作文与引导题必须已有转写/输入文字。
  if (!isImageMaterial(value.sourceFile) && value.sourceText.length < 10) {
    context.addIssue({ code: 'custom', message: '请提供被分析原文', path: ['sourceText'] });
  }
  if (value.guidingQuestion.length < 3 && !isImageMaterial(value.sourceFile)) {
    context.addIssue({ code: 'custom', message: '请提供引导题', path: ['guidingQuestion'] });
  }
  if (value.content.length < 20) {
    context.addIssue({ code: 'custom', message: '作文正文太短', path: ['content'] });
  }
});

export const gradingInputSchema = z.discriminatedUnion('assessmentType', [
  z.object({
    ...common,
    assessmentType: z.literal('paper1'),
    responses: z.array(paper1ResponseSchema).min(1).max(2),
  }).superRefine((value, context) => {
    const expected = expectedPaper1Responses(value.level);
    if (value.responses.length !== expected) {
      context.addIssue({ code: 'custom', message: `${value.level} Paper 1 必须提供${expected === 2 ? '两篇' : '一篇'}应答`, path: ['responses'] });
    }
  }),
  z.object({
    ...common,
    assessmentType: z.literal('paper2'),
    question: z.string().trim().max(2_000),
    works: z.tuple([z.string().trim().min(1), z.string().trim().min(1)]).refine(([first, second]) => first !== second, '两部作品必须不同'),
    content: z.string().trim().max(30_000),
    questionFile: materialRefSchema.optional(),
    contentFile: materialRefSchema.optional(),
  }).superRefine((value, context) => {
    if (value.question.length < 3) {
      context.addIssue({ code: 'custom', message: '请提供所答题目', path: ['question'] });
    }
    if (value.content.length < 20) {
      context.addIssue({ code: 'custom', message: '作文正文太短', path: ['content'] });
    }
  }),
]);

export type GradingInput = z.infer<typeof gradingInputSchema>;

export type GradingImageRole = 'source' | 'guiding' | 'question' | 'essay';

export interface GradingImageAttachment {
  role: GradingImageRole;
  responseIndex: number;
  material: MaterialRef;
  bytes: Uint8Array;
}

const evidenceSchema = z.object({
  paragraph: z.number().int().positive(),
  excerpt: z.string().trim().min(1).max(300),
});

const criterionSchema = z.object({
  criterion: z.enum(['A', 'B', 'C', 'D']),
  score: z.number().int().nonnegative().max(10),
  reason: z.string().trim().min(1).max(1_500),
  strengths: z.array(z.string().trim().min(1).max(500)).max(2),
  citationIds: z.array(z.string()).min(1, '每条评分必须有出处').max(3),
  // 基础结构保持可选以读取旧候选；Paper 1 新报告由 parseAiGrading 强制双引证。
  sourceEvidence: evidenceSchema.optional(),
  essayEvidence: evidenceSchema,
});

const responseSchema = z.object({
  responseIndex: z.number().int().nonnegative().max(1),
  criteria: z.array(criterionSchema).length(4),
});

const suggestionSchema = z.object({
  responseIndex: z.number().int().nonnegative().max(1),
  paragraph: z.number().int().positive(),
  problem: z.string().trim().min(1).max(500),
  action: z.string().trim().min(1).max(1_000),
  sourceEvidence: evidenceSchema.optional(),
  essayEvidence: evidenceSchema.optional(),
});

export const aiGradingSchema = z.object({
  responses: z.array(responseSchema).min(1).max(2),
  suggestions: z.array(suggestionSchema).max(3),
  nextTime: z.string().trim().min(1).max(500),
});

export type AiGrading = z.infer<typeof aiGradingSchema>;

export interface CriterionReport extends Omit<z.infer<typeof criterionSchema>, 'citationIds'> {
  maxScore: number;
  citations: Citation[];
}

export interface GradingReport {
  userId: string;
  assessmentType: AssessmentType;
  level: Level;
  totalScore: number;
  maxScore: number;
  responses: Array<{
    responseIndex: number;
    score: number;
    maxScore: number;
    criteria: CriterionReport[];
  }>;
  suggestions: AiGrading['suggestions'];
  nextTime: string;
}

export function parseGradingInput(value: unknown): GradingInput {
  return gradingInputSchema.parse(value);
}

export function parseAiGrading(value: unknown, assessmentType: AssessmentType, level: Level): AiGrading {
  const report = aiGradingSchema.parse(value);
  const expectedResponses = assessmentType === 'paper1' ? expectedPaper1Responses(level) : 1;
  if (report.responses.length !== expectedResponses) throw new Error(`报告应包含 ${expectedResponses} 篇应答`);

  report.responses.forEach((response, responseIndex) => {
    if (response.responseIndex !== responseIndex) throw new Error('responseIndex 不连续');
    const criteria = new Set(response.criteria.map((item) => item.criterion));
    if (criteria.size !== 4) throw new Error('Criterion 必须恰好为 A/B/C/D');
    for (const criterion of response.criteria) {
      const maxScore = assessmentType === 'paper2' && ['A', 'B'].includes(criterion.criterion) ? 10 : 5;
      if (criterion.score > maxScore) throw new Error(`${criterion.criterion} 分数超过 ${maxScore}`);
      if (assessmentType === 'paper1' && !criterion.sourceEvidence) {
        throw new Error('Paper 1 每条 Criterion 必须提供 sourceEvidence');
      }
    }
  });
  for (const suggestion of report.suggestions) {
    if (suggestion.responseIndex >= expectedResponses) throw new Error('建议指向不存在的应答');
    if (assessmentType === 'paper1') {
      if (!suggestion.sourceEvidence) throw new Error('Paper 1 每条建议必须提供 sourceEvidence');
      if (!suggestion.essayEvidence) throw new Error('Paper 1 每条建议必须提供 essayEvidence');
      if (suggestion.paragraph !== suggestion.essayEvidence.paragraph) {
        throw new Error('建议 paragraph 必须与 essayEvidence.paragraph 一致');
      }
    }
  }
  return report;
}
