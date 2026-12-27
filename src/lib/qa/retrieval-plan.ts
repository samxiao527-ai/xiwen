import { z } from 'zod';

/** 生成前由意图识别轻量判断是否需要检索，以及检索词与是否包含范文。 */
export const qaRetrievalPlanSchema = z.object({
  needed: z.boolean(),
  query: z.string().trim().max(500).default(''),
  includeSamples: z.boolean().default(false),
});
export type QaRetrievalPlan = z.infer<typeof qaRetrievalPlanSchema>;

const SAMPLE_REQUEST_PATTERN = /范文|样例|范例|参考文|sample/i;

/** 检索判断缺失或意图识别降级时的保守兜底：先按原问题真实检索一次，模型仍可忽略不相关资料。 */
export function defaultRetrievalPlan(question: string): QaRetrievalPlan {
  const trimmed = question.trim();
  return {
    needed: true,
    query: trimmed.slice(0, 500),
    includeSamples: SAMPLE_REQUEST_PATTERN.test(trimmed),
  };
}
