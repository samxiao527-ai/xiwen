import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  from: vi.fn(),
  providerGenerate: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({ from: mocks.from }),
}));

vi.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: () => (modelId: string) => ({
    specificationVersion: 'v4',
    provider: 'deepseek.chat',
    modelId,
    supportedUrls: {},
    doGenerate: (...args: unknown[]) => mocks.providerGenerate(modelId, ...args),
    doStream: vi.fn(),
  }),
}));

import { deepseekModelForUsage } from '@/lib/token-usage/model';
import { withTokenUsageAccount } from '@/lib/token-usage/context';
import { recordTokenUsage } from '@/lib/token-usage/record';
import { normalizeTokenUsage } from '@/lib/token-usage/usage';

const providerResult = {
  content: [{ type: 'text', text: 'ok' }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: {
    inputTokens: { total: 1200, noCache: 700, cacheRead: 500, cacheWrite: undefined },
    outputTokens: { total: 300, text: 180, reasoning: 120 },
    raw: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500, prompt_cache_hit_tokens: 500, prompt_cache_miss_tokens: 700 },
  },
};

const recordInput = {
  accountId: 'user-1',
  providerCallId: 'call-1',
  modelId: 'deepseek-flash',
  feature: 'grading' as const,
  inputTokens: 1200,
  cacheHitTokens: 500,
  cacheMissTokens: 700,
  outputTokens: 300,
  reasoningTokens: 120,
  totalTokens: 1500,
};

beforeEach(() => {
  mocks.upsert.mockReset();
  mocks.from.mockReset();
  mocks.providerGenerate.mockReset();
  mocks.from.mockReturnValue({ upsert: mocks.upsert });
  mocks.upsert.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DeepSeek usage 规整', () => {
  it('读取真实的输入、缓存命中/未命中、输出与推理 Token，并计算总量', () => {
    expect(normalizeTokenUsage(providerResult.usage)).toEqual({
      inputTokens: 1200,
      cacheHitTokens: 500,
      cacheMissTokens: 700,
      outputTokens: 300,
      reasoningTokens: 120,
      totalTokens: 1500,
    });
  });

  it('缓存命中数异常时不超过输入总量，保证分项与输入一致', () => {
    const usage = normalizeTokenUsage({
      inputTokens: { total: 100, noCache: 0, cacheRead: 180 },
      outputTokens: { total: 20 },
    });
    expect(usage).toMatchObject({ inputTokens: 100, cacheHitTokens: 100, cacheMissTokens: 0, totalTokens: 120 });
  });

  it.each([null, undefined, {}, { inputTokens: {}, outputTokens: {} }, { inputTokens: { total: -1 }, outputTokens: { total: 1.5 } }])(
    '没有有效 usage 时不虚增 Token：%j',
    (usage) => {
      expect(normalizeTokenUsage(usage)).toBeNull();
    },
  );
});

describe('按账号写入 Token 用量', () => {
  it('把账号、模型、功能、各 Token 分项写入记账表，并按 provider_call_id 幂等', async () => {
    await expect(recordTokenUsage(recordInput)).resolves.toBe(true);
    expect(mocks.from).toHaveBeenCalledWith('llm_token_usage_events');
    expect(mocks.upsert).toHaveBeenCalledWith({
      user_id: 'user-1',
      provider_call_id: 'call-1',
      provider: 'deepseek',
      model_id: 'deepseek-flash',
      feature: 'grading',
      input_tokens: 1200,
      cache_hit_tokens: 500,
      cache_miss_tokens: 700,
      output_tokens: 300,
      reasoning_tokens: 120,
      total_tokens: 1500,
    }, { onConflict: 'provider_call_id', ignoreDuplicates: true });
  });

  it('数据库报错只告警、不抛出，不影响已成功的模型调用', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.upsert.mockResolvedValue({ error: { message: 'db unavailable' } });

    await expect(recordTokenUsage(recordInput)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('DeepSeek 调用中间件', () => {
  it('模型调用成功且处于登录账号上下文时，在返回结果前写入一条用量', async () => {
    mocks.providerGenerate.mockResolvedValue(providerResult);
    const model = deepseekModelForUsage('deepseek-flash', 'qa');

    const result = await withTokenUsageAccount('user-1', () => model.doGenerate({ prompt: [] } as never));

    expect(result).toBe(providerResult);
    expect(mocks.providerGenerate).toHaveBeenCalledWith('deepseek-flash', expect.anything());
    expect(mocks.upsert).toHaveBeenCalledOnce();
    const [row, options] = mocks.upsert.mock.calls[0];
    expect(row).toMatchObject({
      user_id: 'user-1',
      provider: 'deepseek',
      model_id: 'deepseek-flash',
      feature: 'qa',
      input_tokens: 1200,
      cache_hit_tokens: 500,
      cache_miss_tokens: 700,
      output_tokens: 300,
      reasoning_tokens: 120,
      total_tokens: 1500,
    });
    expect(row.provider_call_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(options).toEqual({ onConflict: 'provider_call_id', ignoreDuplicates: true });
  });

  it('没有登录账号上下文时不写记录', async () => {
    mocks.providerGenerate.mockResolvedValue(providerResult);
    const model = deepseekModelForUsage('deepseek-flash', 'grading');

    await model.doGenerate({ prompt: [] } as never);

    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('DeepSeek 未返回 usage 的失败或空 usage 调用不写记录', async () => {
    mocks.providerGenerate.mockResolvedValueOnce({
      ...providerResult,
      usage: { inputTokens: { total: undefined }, outputTokens: { total: undefined } },
    });
    const model = deepseekModelForUsage('deepseek-flash', 'chat_intent');
    await withTokenUsageAccount('user-1', () => model.doGenerate({ prompt: [] } as never));
    expect(mocks.upsert).not.toHaveBeenCalled();

    mocks.providerGenerate.mockRejectedValueOnce(new Error('provider 500'));
    await expect(withTokenUsageAccount('user-1', () => model.doGenerate({ prompt: [] } as never))).rejects.toThrow('provider 500');
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('记账失败时仍把真实的模型结果返回给业务流程', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.providerGenerate.mockResolvedValue(providerResult);
    mocks.upsert.mockRejectedValue(new Error('network down'));
    const model = deepseekModelForUsage('deepseek-flash', 'quick_review');

    await expect(withTokenUsageAccount('user-1', () => model.doGenerate({ prompt: [] } as never))).resolves.toBe(providerResult);
    expect(warn).toHaveBeenCalledOnce();
  });
});
