import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const accessSource = readFileSync(new URL('../../src/lib/access/pilot.ts', import.meta.url), 'utf8');
const scriptSource = readFileSync(new URL('../../scripts/manage-pilot-access.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../supabase/migrations/0015_pilot_access.sql', import.meta.url), 'utf8');

describe('白名单服务端边界静态检查', () => {
  it('access 查询限定为 server-only 并使用既有 service-role 封装', () => {
    expect(accessSource).toContain("import 'server-only'");
    expect(accessSource).toContain("from '@/lib/supabase/admin'");
    expect(accessSource).not.toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  });

  it('没有公开状态 API 或管理 RPC', () => {
    expect(accessSource).not.toMatch(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)/);
    expect(scriptSource).not.toContain('.rpc(');
    expect(migration).not.toMatch(/create\s+(or\s+replace\s+)?function/i);
  });

  it('管理脚本不读取或打印明文 service key', () => {
    expect(scriptSource).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(scriptSource).not.toContain('COZE_SUPABASE_SERVICE_ROLE_KEY');
    expect(scriptSource).not.toContain('serviceRoleKey');
  });
});
