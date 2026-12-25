import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../supabase/migrations/0015_pilot_access.sql', import.meta.url), 'utf8');
const normalized = sql.replace(/\s+/g, ' ').toLowerCase();

describe('pilot_access_grants 迁移契约', () => {
  it('创建唯一用户授权记录及规定字段', () => {
    expect(normalized).toContain('create table public.pilot_access_grants (');
    expect(normalized).toContain('id uuid primary key default gen_random_uuid()');
    expect(normalized).toContain(
      'user_id uuid not null unique references auth.users(id) on delete cascade',
    );
    expect(normalized).toContain('institution_name text not null');
    expect(normalized).toContain("status text not null check (status in ('active','revoked'))");
    expect(normalized).toContain('granted_by text not null');
    expect(normalized).toContain('created_at timestamptz not null default now()');
    expect(normalized).toContain('revoked_at timestamptz');
  });

  it('撤销时间与状态始终一致', () => {
    expect(normalized).toContain(
      "(status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null)",
    );
  });

  it('启用 RLS，本人只能 SELECT 自己，浏览器角色不能写', () => {
    expect(normalized).toContain('alter table public.pilot_access_grants enable row level security');
    expect(normalized).toContain('create policy pilot_access_grants_owner_select');
    expect(normalized).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(normalized).toContain('revoke all on table public.pilot_access_grants from anon, authenticated');
    expect(normalized).toContain('grant select on table public.pilot_access_grants to authenticated');
    expect(normalized).toContain(
      'grant select, insert, update, delete on table public.pilot_access_grants to service_role',
    );
  });

  it('仅新增 0015 迁移且不创建管理 RPC', () => {
    expect(normalized).not.toMatch(/create\s+(or\s+replace\s+)?function/);
    expect(normalized).not.toContain('grant execute');
  });
});
