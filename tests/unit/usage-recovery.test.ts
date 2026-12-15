import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));

import { reserveFreeQa, safelyReleaseFreeQaReservation } from '@/lib/usage/service';

beforeEach(() => {
  mocks.rpc.mockReset();
});

describe('生产预占前的全局过期回收', () => {
  const reservationRow = {
    reservation_id: 'r1', user_id: 'u1', request_id: 'q1', usage_date: '2026-01-01',
    status: 'reserved', attempt_token: 'a1', result: null, expires_at: '2026-01-01T00:10:00Z', replayed: false,
  };

  it('reserveFreeQa 先执行默认有界回收，再创建预占', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 0, error: null }).mockResolvedValueOnce({ data: reservationRow, error: null });

    await expect(reserveFreeQa('u1', 'q1')).resolves.toMatchObject({ reservationId: 'r1', attemptToken: 'a1' });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['recover_expired_usage', 'reserve_free_qa']);
    expect(mocks.rpc.mock.calls[0][1]).toEqual({ p_batch_size: 50 });
  });

  it('回收失败时拒绝创建新预占，避免旧预留继续泄漏', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'database unavailable' } });

    await expect(reserveFreeQa('u1', 'q1')).rejects.toThrow('database unavailable');
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith('recover_expired_usage', { p_batch_size: 50 });
  });
});

describe('预占释放异常隔离', () => {
  it('release 失败被独立捕获，不掩盖原始异常，并保留租约恢复机会', async () => {
    const release = vi.fn().mockRejectedValue(new Error('database unavailable'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const original = new Error('original model failure');
    await expect(safelyReleaseFreeQaReservation({
      reservationId: 'r1', attemptToken: 'a1', userId: 'u1', requestId: 'q1', usageDate: '2026-01-01',
      status: 'reserved', expiresAt: '2026-01-01T00:10:00Z', replayed: false,
    }, original.message, release)).resolves.toBeUndefined();
    expect(release).toHaveBeenCalledWith('r1', 'a1', original.message);
    expect(consoleError).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });
});
