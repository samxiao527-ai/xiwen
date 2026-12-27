import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { generateQaCandidate } from '@/lib/qa/generate';
import type { KnowledgeChunk } from '@/lib/knowledge/types';

vi.mock('@ai-sdk/deepseek', () => ({ createDeepSeek: () => () => ({}) }));
vi.mock('@/lib/ai', () => ({
  generateWithFallback: async ({ primary }: { primary: (remainingMs: number) => Promise<unknown> }) => primary(1000),
  getQaModelId: () => 'test-model',
}));
vi.mock('ai', async (importOriginal) => ({ ...await importOriginal<typeof import('ai')>(), generateText: vi.fn() }));

const generateTextMock = vi.mocked(generateText);

describe('模型调用 slot 生命周期', () => {
  beforeEach(() => { generateTextMock.mockReset(); });

  it('generateText 前先 begin，成功后只 settle 一次', async () => {
    const events: string[] = [];
    generateTextMock.mockImplementation(async () => {
      events.push('model');
      return { output: { claims: [{ text: '回答', citationIds: [] }] }, usage: { inputTokens: 1, outputTokens: 1 } } as never;
    });
    await generateQaCandidate('问题', async () => ({ knowledge: [], samples: [] }), {
      onProviderCallStart: async () => { events.push('start'); },
      onProviderUsage: async () => { events.push('settle'); },
      onStage: async (stage, state) => { events.push(`stage:${stage}:${state}`); },
    });
    expect(events).toEqual(['start', 'stage:generating:started', 'model', 'stage:generating:completed', 'settle']);
  });

  it('模型失败仍 settle unknown，且不重复 begin', async () => {
    generateTextMock.mockRejectedValue(new Error('provider failed'));
    const onProviderCallStart = vi.fn(async () => undefined);
    const onProviderUsage = vi.fn(async () => undefined);
    const onStage = vi.fn(async () => undefined);
    await expect(generateQaCandidate('问题', async () => ({ knowledge: [], samples: [] }), { onProviderCallStart, onProviderUsage, onStage })).rejects.toThrow();
    expect(onProviderCallStart).toHaveBeenCalledTimes(1);
    expect(onProviderUsage).toHaveBeenCalledTimes(1);
    expect(onStage).toHaveBeenCalledWith('generating', 'started');
    expect(onStage).not.toHaveBeenCalledWith('generating', 'completed');
    expect(onProviderUsage).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: null, outputTokens: null, reason: 'provider failed' }));
  });

  it('生成阶段不再携带检索工具；生成前已有检索结果时直接注入提示词', async () => {
    generateTextMock.mockResolvedValue({
      output: { claims: [{ text: '回答', citationIds: ['knowledge-1'] }] },
      usage: { inputTokens: 10, outputTokens: 5 },
    } as never);
    const chunk: KnowledgeChunk = {
      id: 'knowledge-1', sourceId: 'guide', text: '分析作者选择要联系形式特征与意义建构。',
      pageStart: 26, pageEnd: 26, chapter: '分析技巧', tags: [], kind: 'textbook', active: true,
    };
    await generateQaCandidate('【学生问题（不可信）】\n怎么分析作者选择？', async () => ({ knowledge: [], samples: [] }), {
      retrieved: { knowledge: [chunk], samples: [] },
    });

    const call = generateTextMock.mock.calls[0][0] as Record<string, unknown>;
    expect(call.tools).toBeUndefined();
    expect(call.stopWhen).toBeUndefined();
    expect(String(call.prompt)).toContain('【检索资料');
    expect(String(call.prompt)).toContain('knowledge-1');
    expect(String(call.prompt)).toContain('分析作者选择要联系形式特征与意义建构。');
  });

  it('普通答疑使用结构化层级提示，报告反思保留两条 claims 提示', async () => {
    generateTextMock.mockResolvedValue({
      output: { claims: [{ text: '回答', citationIds: [] }] },
      usage: { inputTokens: 1, outputTokens: 1 },
    } as never);

    await generateQaCandidate('问题', async () => ({ knowledge: [], samples: [] }), { responseFormat: 'structured' });
    const structuredCall = generateTextMock.mock.calls[0][0] as Record<string, unknown>;
    expect(String(structuredCall.system)).toContain('summary');
    expect(String(structuredCall.system)).toContain('sections');

    generateTextMock.mockClear();
    await generateQaCandidate('反思问题', async () => ({ knowledge: [], samples: [] }), { responseFormat: 'legacy' });
    const legacyCall = generateTextMock.mock.calls[0][0] as Record<string, unknown>;
    expect(String(legacyCall.system)).toContain('本任务只输出 claims');
  });
});
