import { describe, expect, it } from 'vitest';
import { chatDemandSlotsSchema } from '@/lib/chat/schema';
import { defaultRetrievalPlan, qaRetrievalPlanSchema } from '@/lib/qa/retrieval-plan';

describe('生成前检索判断 qaRetrievalPlan', () => {
  it('校验 needed/query/includeSamples 并提供缺省值', () => {
    expect(qaRetrievalPlanSchema.parse({ needed: true, query: ' 作者选择 ' })).toEqual({
      needed: true,
      query: '作者选择',
      includeSamples: false,
    });
    expect(qaRetrievalPlanSchema.parse({ needed: false })).toEqual({
      needed: false,
      query: '',
      includeSamples: false,
    });
    expect(qaRetrievalPlanSchema.safeParse({ needed: 'yes' }).success).toBe(false);
    expect(qaRetrievalPlanSchema.safeParse({ needed: true, query: '问'.repeat(501) }).success).toBe(false);
  });

  it('意图槽位可以携带 retrieval，并在非 qa 槽位中省略', () => {
    const slots = chatDemandSlotsSchema.parse({
      questionText: '怎么分析作者选择？',
      retrieval: { needed: true, query: '作者选择 形式特征' },
    });
    expect(slots.retrieval).toEqual({ needed: true, query: '作者选择 形式特征', includeSamples: false });
    expect(chatDemandSlotsSchema.parse({ questionText: '只有问题' }).retrieval).toBeUndefined();
  });

  it('检索判断缺失时保守兜底为按原问题检索；只在明确需要范文时包含范文', () => {
    expect(defaultRetrievalPlan('  怎么分析作者选择？  ')).toEqual({
      needed: true,
      query: '怎么分析作者选择？',
      includeSamples: false,
    });
    expect(defaultRetrievalPlan('广告分析范文有什么可借鉴的？').includeSamples).toBe(true);
    expect(defaultRetrievalPlan('举一个样例说明').includeSamples).toBe(true);
    expect(defaultRetrievalPlan('问'.repeat(800)).query).toHaveLength(500);
  });
});
