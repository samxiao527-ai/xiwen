import { describe, expect, it, vi } from 'vitest';
import { getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import { answerQuestion, type QaDependencies } from '@/lib/qa/service';

// 本地锁定评分标准 + mock 检索/保存：验证真实资料筛选、引用与回答/拒答逻辑，
// 不访问外部 embedding 或 Supabase，也不把此用例当作真实向量检索验证。
function localDependencies(assessmentType: 'paper1' | 'paper2') {
  const rubrics = getLockedRubricChunks(assessmentType);
  const dependencies: QaDependencies = {
    retrieve: vi.fn(async () => ({ knowledge: rubrics, samples: [] })),
    fetchRubricChunks: vi.fn(async () => rubrics),
    generate: vi.fn().mockRejectedValue(new Error('考纲事实不应调用生成模型')),
    save: vi.fn(async ({ conversationId }: { conversationId?: string }) => ({
      conversationId: conversationId ?? 'local-conversation', messageId: 'local-message',
    })),
  };
  return { dependencies, rubrics };
}

describe('考纲事实问答带出处', () => {
  it('Paper 2 Criterion A 满分与页码', async () => {
    const { dependencies, rubrics } = localDependencies('paper2');
    const criterionA = rubrics.find((chunk) => chunk.criterion === 'A');
    expect(criterionA).toMatchObject({ kind: 'official_rubric', assessmentType: 'paper2', active: true });

    const result = await answerQuestion({ userId: 'local-user', question: 'Paper 2 Criterion A 满分是多少？' }, dependencies);
    expect(result.kind).toBe('answer');
    const text = result.claims.map((claim) => claim.text).join('\n');
    expect(text).toContain('10');
    expect(text).toContain('第');
    expect(text).toContain('页');
    const citations = result.claims.flatMap((claim) => claim.citations);
    expect(citations.map((citation) => citation.chunkId)).toEqual(['rubric-2021-paper2-A']);
    expect(citations[0]).toMatchObject({
      sourceId: 'official-langlit-2021',
      kind: 'official_rubric',
      pageStart: criterionA!.pageStart,
      pageEnd: criterionA!.pageEnd,
    });
    expect(citations[0].pageStart).toBeGreaterThan(0);
    expect(dependencies.retrieve).toHaveBeenCalledWith(expect.objectContaining({ assessmentType: 'paper2' }));
    expect(dependencies.fetchRubricChunks).toHaveBeenCalledWith('paper2');
    expect(dependencies.generate).not.toHaveBeenCalled();
  });

  it('Paper 1 总分与四项标准数量', async () => {
    const { dependencies, rubrics } = localDependencies('paper1');
    expect(rubrics).toHaveLength(4);
    expect(rubrics.every((chunk) => chunk.kind === 'official_rubric' && chunk.assessmentType === 'paper1' && chunk.active)).toBe(true);

    const result = await answerQuestion({ userId: 'local-user', question: 'Paper 1 有几项评分标准？总分多少？' }, dependencies);
    expect(result.kind).toBe('answer');
    const text = result.claims.map((claim) => claim.text).join('\n');
    expect(text).toContain('四项');
    expect(text).toContain('20');
    const citations = result.claims.flatMap((claim) => claim.citations);
    expect(citations.map((citation) => citation.chunkId)).toEqual([
      'rubric-2021-paper1-A', 'rubric-2021-paper1-B', 'rubric-2021-paper1-C', 'rubric-2021-paper1-D',
    ]);
    for (const citation of citations) {
      expect(citation.sourceId).toBe('official-langlit-2021');
      expect(citation.kind).toBe('official_rubric');
      expect(citation.pageStart).toBeGreaterThan(0);
    }
    expect(dependencies.retrieve).toHaveBeenCalledWith(expect.objectContaining({ assessmentType: 'paper1' }));
    expect(dependencies.fetchRubricChunks).toHaveBeenCalledWith('paper1');
    expect(dependencies.generate).not.toHaveBeenCalled();
  });
});
