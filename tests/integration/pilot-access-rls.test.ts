import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertLocalSupabase, loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);
if (enabled) assertLocalSupabase(url);

// 只连接本地、且已由外部环境应用 0015 的数据库；本测试绝不自行执行迁移。
describe.skipIf(!enabled)('pilot_access_grants 在线 RLS（本地已迁移库）', () => {
  let admin: SupabaseClient;
  let first: SupabaseClient;
  let second: SupabaseClient;
  let anonymous: SupabaseClient;
  const users: User[] = [];
  let unavailableReason: string | undefined;

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false, autoRefreshToken: false } });
    try {
      const probe = await admin.from('pilot_access_grants').select('id').limit(1);
      if (probe.error) {
        if (['P42P01', 'PGRST205'].includes(probe.error.code)) {
          unavailableReason = '本地库尚未应用 0015_pilot_access.sql，按约束未执行迁移';
          return;
        }
        if (/fetch failed|ECONNREFUSED/i.test(probe.error.message)) {
          unavailableReason = '本地 Supabase 不可用';
          return;
        }
        throw probe.error;
      }
    } catch (error) {
      if (error instanceof TypeError || /fetch failed|ECONNREFUSED/i.test(String(error))) {
        unavailableReason = '本地 Supabase 不可用';
        return;
      }
      throw error;
    }

    for (const label of ['first', 'second']) {
      const email = `pilot-rls-${label}-${crypto.randomUUID()}@example.test`;
      const password = crypto.randomUUID();
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      users.push(data.user);
      const client = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: signInError } = await client.auth.signInWithPassword({ email, password });
      if (signInError) throw signInError;
      if (label === 'first') first = client;
      else second = client;
    }
    anonymous = createClient(url!, anonKey!, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  beforeEach((context) => {
    if (unavailableReason) context.skip(unavailableReason);
  });

  afterAll(async () => {
    if (!admin) return;
    for (const user of users) await admin.auth.admin.deleteUser(user.id);
  });

  function activeGrant(userId: string) {
    return {
      user_id: userId,
      institution_name: '本地 RLS 测试机构',
      status: 'active',
      granted_by: 'automated-local-test',
      revoked_at: null,
    };
  }

  it('service-role 可直接授予和撤销，状态约束生效', async () => {
    const granted = await admin.from('pilot_access_grants').upsert(activeGrant(users[0].id), { onConflict: 'user_id' });
    expect(granted.error).toBeNull();
    const revokedAt = new Date().toISOString();
    const revoked = await admin.from('pilot_access_grants').update({
      status: 'revoked', revoked_at: revokedAt, granted_by: 'automated-local-test',
    }).eq('user_id', users[0].id);
    expect(revoked.error).toBeNull();
    const { data } = await admin.from('pilot_access_grants').select('status,revoked_at').eq('user_id', users[0].id).single();
    expect(data?.status).toBe('revoked');
    expect(new Date(data!.revoked_at).toISOString()).toBe(new Date(revokedAt).toISOString());

    const inconsistent = await admin.from('pilot_access_grants').upsert({
      ...activeGrant(users[1].id), revoked_at: revokedAt,
    }, { onConflict: 'user_id' });
    expect(inconsistent.error).not.toBeNull();
  });

  it('本人能 SELECT 自己的记录，其他用户和匿名角色不可见', async () => {
    const granted = await admin.from('pilot_access_grants').upsert(activeGrant(users[0].id), { onConflict: 'user_id' });
    expect(granted.error).toBeNull();
    const own = await first.from('pilot_access_grants').select('user_id,institution_name,status').eq('user_id', users[0].id);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);
    const other = await second.from('pilot_access_grants').select('*').eq('user_id', users[0].id);
    expect(other.data).toEqual([]);
    const anon = await anonymous.from('pilot_access_grants').select('*').eq('user_id', users[0].id);
    expect(anon.error).toMatchObject({ code: '42501' });
    expect(anon.data).toBeNull();
  });

  it('authenticated 与 anon 均不能 INSERT、UPDATE、DELETE', async () => {
    const granted = await admin.from('pilot_access_grants').upsert(activeGrant(users[0].id), { onConflict: 'user_id' });
    expect(granted.error).toBeNull();
    const inserted = await second.from('pilot_access_grants').insert(activeGrant(users[1].id));
    expect(inserted.error).not.toBeNull();
    const updated = await first.from('pilot_access_grants').update({ institution_name: '越权修改' }).eq('user_id', users[0].id);
    expect(updated.error).not.toBeNull();
    const deleted = await first.from('pilot_access_grants').delete().eq('user_id', users[0].id);
    expect(deleted.error).not.toBeNull();
    const anonInserted = await anonymous.from('pilot_access_grants').insert(activeGrant(users[1].id));
    expect(anonInserted.error).not.toBeNull();
  });
});
