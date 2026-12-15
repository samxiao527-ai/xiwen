import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { generateQaCandidate } from '@/lib/qa/generate';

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
});
