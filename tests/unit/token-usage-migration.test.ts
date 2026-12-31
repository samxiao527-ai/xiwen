import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOKEN_USAGE_FEATURES } from '@/lib/token-usage/features';

const sql = readFileSync(new URL('../../supabase/migrations/0018_llm_token_usage.sql', import.meta.url), 'utf8');
const accountService = readFileSync(new URL('../../src/lib/account/service.ts', import.meta.url), 'utf8');

describe('Token 用量记账迁移', () => {
  it('每次调用一行、账号随 auth 用户级联删除、provider_call_id 唯一', () => {
    expect(sql).toMatch(/create table public\.llm_token_usage_events/);
    expect(sql).toMatch(/user_id uuid not null references auth\.users\(id\) on delete cascade/);
    expect(sql).toMatch(/provider_call_id uuid not null unique/);
    expect(sql).toMatch(/provider text not null default 'deepseek'/);
  });

  it('Token 分项非负，总量与输入/输出、缓存分项与输入一致', () => {
    for (const column of ['input_tokens', 'cache_hit_tokens', 'cache_miss_tokens', 'output_tokens', 'reasoning_tokens', 'total_tokens']) {
      expect(sql).toContain(`${column} integer not null`);
      expect(sql).toMatch(new RegExp(`${column} >= 0`));
    }
    expect(sql).toContain('total_tokens = input_tokens + output_tokens');
    expect(sql).toContain('cache_hit_tokens + cache_miss_tokens = input_tokens');
  });

  it('所有调用场景都在约束内', () => {
    for (const feature of TOKEN_USAGE_FEATURES) expect(sql).toContain(`'${feature}'`);
  });

  it('启用 RLS 并收回浏览器角色权限，仅服务端服务角色可写', () => {
    expect(sql).toContain('alter table public.llm_token_usage_events enable row level security');
    expect(sql).toContain('revoke all on table public.llm_token_usage_events from public, anon, authenticated');
    expect(sql).toContain('grant select, insert on table public.llm_token_usage_events to service_role');
    expect(sql).not.toMatch(/create policy/i);
  });

  it('创建按账号/时间查询的索引，并在账号删除时清理用量记录', () => {
    expect(sql).toContain('llm_token_usage_events_user_created on public.llm_token_usage_events (user_id, created_at desc)');
    expect(sql).toContain('llm_token_usage_events_created on public.llm_token_usage_events (created_at desc)');
    expect(accountService).toContain("await remove('tokenUsageEvents', 'llm_token_usage_events');");
  });
});
