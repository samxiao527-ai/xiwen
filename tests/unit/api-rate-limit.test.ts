import { describe, expect, it, vi } from 'vitest';
import { checkApiRateLimit, RateLimitUnavailableError } from '@/lib/api-rate-limit';

describe('Postgres 共享 API 限流', () => {
  it('把用户、IP、路由和类别交给同一个原子 RPC，不使用进程内计数', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ allowed: true, retry_after_seconds: 0 }], error: null });
    const client = { rpc };
    const result = await checkApiRateLimit(client, {
      userId: 'u1', ip: '127.0.0.1', route: '/api/ask', category: 'qa', limit: 30, windowSeconds: 60,
    });
    expect(result).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(rpc).toHaveBeenCalledWith('check_api_rate_limit', {
      p_user_id: 'u1', p_ip: '127.0.0.1', p_route: '/api/ask', p_category: 'qa', p_limit: 30, p_window_seconds: 60,
    });
  });

  it('数据库不可用时明确失败，绝不退化为进程内窗口', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'database unavailable' } }) };
    await expect(checkApiRateLimit(client, { ip: '127.0.0.1', route: '/api/ask', category: 'qa' }))
      .rejects.toBeInstanceOf(RateLimitUnavailableError);
  });

  it('数据库返回超限窗口时保留重试秒数', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: [{ allowed: false, retry_after_seconds: 42 }], error: null }) };
    await expect(checkApiRateLimit(client, { ip: '127.0.0.1', route: '/api/ask', category: 'qa' }))
      .resolves.toEqual({ allowed: false, retryAfterSeconds: 42 });
  });
});
