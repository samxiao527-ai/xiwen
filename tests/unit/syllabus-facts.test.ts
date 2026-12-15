import { describe, expect, it, vi } from 'vitest';
import { getSyllabusFactAnswer, isSyllabusQuestion } from '@/lib/knowledge/syllabus-facts';
import { getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import { answerQuestion, type QaDependencies } from '@/lib/qa/service';
import { chatIntentCandidateSchema } from '@/lib/chat/schema';
import { SYLLABUS_ACCEPTANCE_CASES } from '../fixtures/syllabus-facts';

function chunksFor(assessmentType: 'paper1' | 'paper2') {
  return getLockedRubricChunks(assessmentType);
}

function dependencies(overrides: Partial<QaDependencies> = {}): QaDependencies {
  return {
    retrieve: vi.fn(async ({ assessmentType }) => ({
      knowledge: assessmentType ? chunksFor(assessmentType) : [...chunksFor('paper1'), ...chunksFor('paper2')],
      samples: [],
    })),
    fetchRubricChunks: vi.fn(async (assessmentType) => chunksFor(assessmentType)),
    generate: vi.fn().mockRejectedValue(new Error('考纲事实不应调用生成模型')),
    save: vi.fn(async ({ conversationId }: { conversationId?: string }) => ({
      conversationId: conversationId ?? 'conversation-1', messageId: 'message-1',
    })),
    ...overrides,
  };
}

describe('锁定考纲事实表', () => {
  it.each(SYLLABUS_ACCEPTANCE_CASES)('$question', async (testCase) => {
    const result = getSyllabusFactAnswer(testCase.question, chunksFor(testCase.assessmentType));
    expect(result).not.toBeNull();
    for (const expected of testCase.expected) expect(result!.claims[0].text).toContain(expected);
    expect(result!.claims[0].text).toMatch(/第 .*页/);
    expect(result!.claims[0].citations.map((citation) => citation.chunkId)).toEqual(
      testCase.criteria.map((criterion) => `rubric-2021-${testCase.assessmentType}-${criterion}`),
    );
    expect(Math.min(...result!.claims[0].citations.map((citation) => citation.pageStart))).toBe(testCase.pageStart);
    expect(Math.max(...result!.claims[0].citations.map((citation) => citation.pageEnd))).toBe(testCase.pageEnd);
  });

  it('识别考纲相关词，但不把普通写作建议当成考纲问题', () => {
    expect(isSyllabusQuestion('考纲对 Criterion B 有什么要求？')).toBe(true);
    expect(isSyllabusQuestion('怎样把作者选择写得更具体？')).toBe(false);
  });
});

describe('考纲问答生成模型门禁', () => {
  it.each(SYLLABUS_ACCEPTANCE_CASES)('直出且带出处：$question', async (testCase) => {
    const deps = dependencies();
    const result = await answerQuestion({ userId: 'u1', question: testCase.question }, deps);
    expect(result.kind).toBe('answer');
    for (const expected of testCase.expected) expect(result.claims[0].text).toContain(expected);
    expect(result.claims[0].citations.length).toBeGreaterThan(0);
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it.each(SYLLABUS_ACCEPTANCE_CASES)('检索宕机时拒答：$question', async (testCase) => {
    const deps = dependencies({
      retrieve: vi.fn().mockRejectedValue(new Error('database offline')),
      fetchRubricChunks: vi.fn().mockRejectedValue(new Error('database offline')),
    });
    const result = await answerQuestion({ userId: 'u1', question: testCase.question }, deps);
    expect(result.kind).toBe('refusal');
    expect(result.message).toContain('官方指南');
    expect(result.claims).toEqual([]);
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it('检索为空时即使锁定 JSON 可用也拒答', async () => {
    const deps = dependencies({
      retrieve: vi.fn().mockResolvedValue({ knowledge: [], samples: [] }),
      fetchRubricChunks: vi.fn().mockResolvedValue([]),
    });
    const result = await answerQuestion({ userId: 'u1', question: 'Paper 2 Criterion C 满分是多少？' }, deps);
    expect(result.kind).toBe('refusal');
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it('所需 criterion 出处缺失时拒答，不用其他资料顶替', async () => {
    const deps = dependencies({
      retrieve: vi.fn().mockResolvedValue({ knowledge: chunksFor('paper2').filter((chunk) => chunk.criterion !== 'C'), samples: [] }),
      fetchRubricChunks: vi.fn(async () => chunksFor('paper2').filter((chunk) => chunk.criterion !== 'C')),
    });
    const result = await answerQuestion({ userId: 'u1', question: 'Paper 2 Criterion C 满分是多少？' }, deps);
    expect(result.kind).toBe('refusal');
  });

  it('非事实考纲问题检索为空时不调用模型', async () => {
    const deps = dependencies({ retrieve: vi.fn().mockResolvedValue({ knowledge: [], samples: [] }) });
    const result = await answerQuestion({ userId: 'u1', question: '考纲对作者选择的分析有什么要求？' }, deps);
    expect(result.kind).toBe('refusal');
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it('意图 schema 接受 syllabus_fact', () => {
    expect(chatIntentCandidateSchema.parse({ demands: [{ task: 'syllabus_fact', slots: {} }] }).demands[0].task)
      .toBe('syllabus_fact');
  });
});
