import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  generateWithFallback,
  getGradingTimeoutMs,
  ModelGenerationError,
} from '@/lib/ai';

const timeout = () => new DOMException('The operation timed out after 70000ms', 'TimeoutError');
const serverError = () => Object.assign(new Error('upstream 500'), { status: 500 });

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.GRADING_TIMEOUT_MS;
});

describe('模型主备调用预算', () => {
  it('主模型超时后由回退模型恢复', async () => {
    const primary = vi.fn().mockRejectedValue(timeout());
    const fallback = vi.fn().mockResolvedValue({ score: 18 });

    await expect(generateWithFallback({ primary, fallback })).resolves.toEqual({ score: 18 });
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('70s 慢响应模拟超时后可以回退，而不是直接终态失败', async () => {
    vi.useFakeTimers();
    const primary = vi.fn(async () => {
      await vi.advanceTimersByTimeAsync(70_000);
      throw timeout();
    });
    const fallback = vi.fn(async (remainingMs: number) => {
      expect(remainingMs).toBe(30_000);
      return '已恢复';
    });
    const pending = generateWithFallback({ primary, fallback, timeoutMs: 100_000 });
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toBe('已恢复');
    vi.useRealTimers();
  });

  it('主备双失败时报告本次消耗两次预算且仍可任务重试', async () => {
    const primary = vi.fn().mockRejectedValue(timeout());
    const fallback = vi.fn().mockRejectedValue(timeout());

    const error = await generateWithFallback({ primary, fallback }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ModelGenerationError);
    expect(error).toMatchObject({ attemptsUsed: 2, retryable: true });
  });

  it('参数校验等 4xx 错误不调用回退', async () => {
    const primary = vi.fn().mockRejectedValue(Object.assign(new Error('invalid request'), { status: 400 }));
    const fallback = vi.fn().mockResolvedValue('不应成功');

    const error = await generateWithFallback({ primary, fallback }).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ attemptsUsed: 1, retryable: false });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('5xx 主模型错误可以回退', async () => {
    const primary = vi.fn().mockRejectedValue(serverError());
    const fallback = vi.fn().mockResolvedValue('备用结果');
    await expect(generateWithFallback({ primary, fallback })).resolves.toBe('备用结果');
  });

  it('已消耗两次预算时只剩一次主模型调用，总尝试不超过三次', async () => {
    const primary = vi.fn().mockRejectedValue(timeout());
    const fallback = vi.fn().mockResolvedValue('超预算也不应调用');

    const error = await generateWithFallback({ primary, fallback, previousAttempts: 2 })
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ attemptsUsed: 1, retryable: true });
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('未配置回退时保持单一供应商行为', async () => {
    const primary = vi.fn().mockResolvedValue('主模型结果');
    await expect(generateWithFallback({ primary })).resolves.toBe('主模型结果');
    expect(primary).toHaveBeenCalledTimes(1);
  });
});

describe('评分超时配置', () => {
  it('默认 100 秒并允许环境变量覆盖', () => {
    expect(getGradingTimeoutMs()).toBe(100_000);
    process.env.GRADING_TIMEOUT_MS = '120000';
    expect(getGradingTimeoutMs()).toBe(120_000);
  });
});
