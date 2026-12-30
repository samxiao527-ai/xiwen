import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../supabase/migrations/0016_qa_unlimited_access.sql', import.meta.url), 'utf8');
const normalized = sql.replace(/\s+/g, ' ').toLowerCase();

describe('指定试点账号答疑不限次迁移契约', () => {
  it('新增默认关闭的 unlimited_qa 标记，不改变既有授权', () => {
    expect(normalized).toContain(
      'alter table public.pilot_access_grants add column unlimited_qa boolean not null default false',
    );
    expect(normalized).not.toMatch(/update\s+public\.pilot_access_grants/);
  });

  it('只有有效授权且开启标记的账号跳过每账号每日 5 次上限', () => {
    expect(normalized).toContain('create or replace function public.reserve_free_qa');
    expect(normalized).toContain('v_reserved + v_committed >= 5');
    expect(normalized).toContain('from public.pilot_access_grants g');
    expect(normalized).toContain("g.user_id = p_user_id and g.status = 'active' and g.unlimited_qa = true");
    expect(normalized).toContain("raise exception 'quota_exceeded'");
  });

  it('仍保留全局预算与调用硬上限', () => {
    expect(normalized).toContain("raise exception 'unknown_limit_exceeded'");
    expect(normalized).toContain("raise exception 'call_limit_exceeded'");
    expect(normalized).toContain("raise exception 'budget_exceeded'");
  });
});
