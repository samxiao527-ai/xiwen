import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => {
  const maybeSingle = vi.fn();
  const eq = vi.fn();
  const select = vi.fn();
  const from = vi.fn();
  const createClient = vi.fn();
  const query = { maybeSingle, eq, select };
  select.mockReturnValue(query);
  eq.mockReturnValue(query);
  from.mockReturnValue(query);
  createClient.mockReturnValue({ from });
  return { maybeSingle, eq, select, from, createClient };
});

vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: database.createClient,
}));

import {
  hasPilotReportAccess,
  PilotReportAccessError,
  requirePilotReportAccess,
} from '@/lib/access/pilot';

const userId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  database.maybeSingle.mockResolvedValue({ data: null, error: null });
});

describe('hasPilotReportAccess', () => {
  it('无白名单记录时返回 false', async () => {
    await expect(hasPilotReportAccess(userId)).resolves.toBe(false);
    expect(database.from).toHaveBeenCalledWith('pilot_access_grants');
    expect(database.select).toHaveBeenCalledWith('status');
    expect(database.eq).toHaveBeenCalledWith('user_id', userId);
  });

  it('有效授权返回 true', async () => {
    database.maybeSingle.mockResolvedValue({ data: { status: 'active' }, error: null });
    await expect(hasPilotReportAccess(userId)).resolves.toBe(true);
  });

  it('已撤销授权返回 false', async () => {
    database.maybeSingle.mockResolvedValue({ data: { status: 'revoked' }, error: null });
    await expect(hasPilotReportAccess(userId)).resolves.toBe(false);
  });

  it('数据库异常原样抛出，绝不当作无授权', async () => {
    const failure = { code: 'XX000', message: 'database unavailable' };
    database.maybeSingle.mockResolvedValue({ data: null, error: failure });
    await expect(hasPilotReportAccess(userId)).rejects.toBe(failure);
  });
});

describe('requirePilotReportAccess', () => {
  it('有效授权直接通过', async () => {
    database.maybeSingle.mockResolvedValue({ data: { status: 'active' }, error: null });
    await expect(requirePilotReportAccess(userId)).resolves.toBeUndefined();
  });

  it('无授权抛出带 403 和固定错误码的异常', async () => {
    const promise = requirePilotReportAccess(userId);
    await expect(promise).rejects.toBeInstanceOf(PilotReportAccessError);
    await expect(promise).rejects.toMatchObject({
      status: 403,
      code: 'PILOT_REPORT_ACCESS_REQUIRED',
    });
  });

  it('已撤销授权同样抛出 403', async () => {
    database.maybeSingle.mockResolvedValue({ data: { status: 'revoked' }, error: null });
    await expect(requirePilotReportAccess(userId)).rejects.toMatchObject({ status: 403 });
  });

  it('底层故障保持服务异常，不映射成 403', async () => {
    const failure = new Error('service unavailable');
    database.maybeSingle.mockResolvedValue({ data: null, error: failure });
    const promise = requirePilotReportAccess(userId);
    await expect(promise).rejects.toBe(failure);
    await expect(promise).rejects.not.toBeInstanceOf(PilotReportAccessError);
  });
});
