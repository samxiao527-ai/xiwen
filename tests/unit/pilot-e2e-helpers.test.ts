import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: database.createClient }));

import * as helpers from '../e2e/helpers';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'local-test-key');
  database.from.mockReturnValue({ upsert: database.upsert });
  database.upsert.mockResolvedValue({ error: null });
  database.createClient.mockReturnValue({ from: database.from });
});

describe('机构试点 E2E 数据种子', () => {
  it('adminClient 在创建客户端前拒绝非本地 Supabase', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');

    expect(() => helpers.adminClient()).toThrow('安全红线');
    expect(database.createClient).not.toHaveBeenCalled();
  });

  it('白名单种子直接 upsert pilot_access_grants，不使用支付 RPC', async () => {
    const grantPilotAccess = (helpers as unknown as {
      grantPilotAccess?: (userId: string) => Promise<void>;
    }).grantPilotAccess;
    expect(grantPilotAccess).toBeTypeOf('function');

    await grantPilotAccess!('user-1');

    expect(helpers.adminClient()).toBeDefined();
    expect(database.from).toHaveBeenCalledWith('pilot_access_grants');
    expect(database.upsert).toHaveBeenCalledWith({
      user_id: 'user-1',
      institution_name: 'E2E 机构试点',
      status: 'active',
      granted_by: 'e2e',
      revoked_at: null,
    }, { onConflict: 'user_id' });
  });

  it('seedReport 不再引用 grant/bind credits 或任何支付 RPC', () => {
    const content = readFileSync(path.join(process.cwd(), 'tests/e2e/helpers.ts'), 'utf8');

    expect(content).toContain('await grantPilotAccess(userId)');
    expect(content).not.toContain('grantReportCredits');
    expect(content).not.toContain('bindReportCredit');
    expect(content).not.toContain('grant_report_credits');
    expect(content).not.toContain('reserve_report_credit');
    expect(content).not.toContain('commit_report_credit');
  });
});
