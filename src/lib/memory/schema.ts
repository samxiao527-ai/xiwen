import { z } from 'zod';

export const MEMORY_KINDS = ['explicit', 'analytic'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MEMORY_CATEGORIES = ['preference', 'writing_trait', 'learning_track'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_STATUSES = ['active', 'invalid'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export const MEMORY_CLEAR_SCOPES = ['all', 'explicit', 'analytic'] as const;
export type MemoryClearScope = (typeof MEMORY_CLEAR_SCOPES)[number];

export const MAX_MEMORY_CONTENT_LENGTH = 2_000;

// 兼容客户端 ISO 字符串与数据库返回的微秒精度 timestamptz（如 2026-11-16T23:46:57.319702+00:00）。
export const isoDateTimeSchema = z.string().refine(
  (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(value)
    && !Number.isNaN(Date.parse(value)),
  { message: '时间格式不正确' },
);

export interface MemorySource {
  id: string;
  memoryId: string;
  userId: string;
  essayId: string;
  revisionId: string | null;
  createdAt: string;
}

export interface Memory {
  id: string;
  userId: string;
  kind: MemoryKind;
  category: MemoryCategory;
  content: string;
  status: MemoryStatus;
  validFrom: string | null;
  validTo: string | null;
  sourceTaskId: string | null;
  createdAt: string;
  updatedAt: string;
  sources: MemorySource[];
}

export interface MemoryWarning {
  code: 'memory_unavailable';
  operation: string;
  message: string;
}

const memoryContent = z.string().trim().min(1, '记忆内容不能为空').max(MAX_MEMORY_CONTENT_LENGTH, '记忆内容过长');

function assertValidRange(value: { validFrom?: string | null; validTo?: string | null }, context: z.RefinementCtx): void {
  if (value.validFrom && value.validTo && Date.parse(value.validFrom) > Date.parse(value.validTo)) {
    context.addIssue({ code: 'custom', message: '有效范围开始不能晚于结束', path: ['validFrom'] });
  }
}

const requiredIsoDateTime = (message: string) => z.string({ error: message }).pipe(isoDateTimeSchema);

export const explicitMemoryInputSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES),
  content: memoryContent,
  validFrom: isoDateTimeSchema.optional(),
  validTo: isoDateTimeSchema.optional(),
}).superRefine(assertValidRange);
export type ExplicitMemoryInput = z.infer<typeof explicitMemoryInputSchema>;

export const analyticMemoryInputSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES),
  content: memoryContent,
  validFrom: requiredIsoDateTime('分析记忆必须提供有效范围开始'),
  validTo: requiredIsoDateTime('分析记忆必须提供有效范围结束'),
  sources: z.array(z.object({
    essayId: z.string().uuid('来源作文标识格式不正确'),
    revisionId: z.string().uuid().optional(),
  })).min(1, '分析记忆必须至少关联一个来源'),
  sourceTaskId: z.string().uuid('来源任务标识格式不正确').optional(),
}).superRefine(assertValidRange);
export type AnalyticMemoryInput = z.infer<typeof analyticMemoryInputSchema>;

export const updateMemorySchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  content: memoryContent.optional(),
  status: z.enum(MEMORY_STATUSES).optional(),
  validFrom: isoDateTimeSchema.nullable().optional(),
  validTo: isoDateTimeSchema.nullable().optional(),
}).superRefine(assertValidRange);
export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;

export const clearMemoriesSchema = z.object({
  scope: z.enum(MEMORY_CLEAR_SCOPES, { error: '清除记忆必须显式指定范围' }),
  confirm: z.literal(true, { error: '全部清除必须显式确认' }),
});
export type ClearMemoriesInput = z.infer<typeof clearMemoriesSchema>;

export function parseExplicitMemoryInput(raw: unknown): ExplicitMemoryInput {
  return explicitMemoryInputSchema.parse(raw);
}

export function parseAnalyticMemoryInput(raw: unknown): AnalyticMemoryInput {
  return analyticMemoryInputSchema.parse(raw);
}

export function parseUpdateMemoryInput(raw: unknown): UpdateMemoryInput {
  return updateMemorySchema.parse(raw);
}

export function parseClearMemoriesInput(raw: unknown): ClearMemoriesInput {
  return clearMemoriesSchema.parse(raw);
}
