import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runBatch } = vi.hoisted(() => ({ runBatch: vi.fn() }));
vi.mock('@/lib/tasks/cron', () => ({ runTaskCronBatch: runBatch }));

import { GET, maxDuration } from '@/app/api/cron/tasks/route';

const originalSecret = process.env.CRON_SECRET;
const request = (authorization?: string) => new Request('http://localhost/api/cron/tasks', {
  headers: authorization ? { authorization } : {},
});

describe('Vercel Cron 任务路由安全', () => {
  beforeEach(() => {
    runBatch.mockReset();
    runBatch.mockResolvedValue({ tasks: 0, units: 0 });
    process.env.CRON_SECRET = 'unit-test-cron-secret';
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    vi.restoreAllMocks();
  });

  it('secret 缺失或 Bearer 不匹配均返回 401 且不执行任何工作', async () => {
    delete process.env.CRON_SECRET;
    expect((await GET(request('Bearer unit-test-cron-secret'))).status).toBe(401);

    process.env.CRON_SECRET = 'unit-test-cron-secret';
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request('Bearer wrong-secret'))).status).toBe(401);
    expect(runBatch).not.toHaveBeenCalled();
  });

  it('授权 GET 执行批处理，并使用 300 秒上限', async () => {
    runBatch.mockResolvedValue({ tasks: 1, units: 3 });
    const response = await GET(request('Bearer unit-test-cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tasks: 1, units: 3 });
    expect(runBatch).toHaveBeenCalledOnce();
    expect(maxDuration).toBe(300);
  });

  it('未知批处理错误返回 500，让调度器重试', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    runBatch.mockRejectedValue(new Error('database unavailable'));
    expect((await GET(request('Bearer unit-test-cron-secret'))).status).toBe(500);
  });
});
