import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { beginUsageCall, commitFreeQaUsage, recordUsageCost, recoverExpiredUsage, releaseFreeQaReservation, reserveFreeQa } from '@/lib/usage/service';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);
let admin: SupabaseClient;
const userIds: string[] = [];

async function createUser() {
  const { data, error } = await admin.auth.admin.createUser({ email: `usage-${crypto.randomUUID()}@example.test`, email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  return data.user.id;
}

async function withEnv(values: Record<string, string>, run: () => Promise<void>) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { await run(); } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

describe.skipIf(!enabled)('免费答疑原子配额', () => {
  beforeAll(() => { admin = createClient(url!, serviceKey!); });
  afterAll(async () => { await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id))); });

  it('每日前 5 次成功，第 6 次返回 429，次日恢复', async () => {
    const userId = await createUser();
    for (let index = 1; index <= 5; index += 1) {
      const reservation = await reserveFreeQa(userId, `daily-${index}`);
      await commitFreeQaUsage({ reservationId: reservation.reservationId, attemptToken: reservation.attemptToken });
    }
    await expect(reserveFreeQa(userId, 'daily-6')).rejects.toMatchObject({ name: 'FreeQaDeniedError', code: 'quota_exceeded', status: 429 });
    const { error } = await admin.from('usage_counters').update({ usage_date: '2000-01-01' }).eq('user_id', userId);
    expect(error).toBeNull();
    const tomorrow = await reserveFreeQa(userId, 'tomorrow-1');
    expect(tomorrow.status).toBe('reserved');
    expect(tomorrow.usageDate).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()));
  });

  it('两个并发请求不能同时获得最后一个名额', async () => {
    const userId = await createUser();
    for (let index = 1; index <= 4; index += 1) {
      const reservation = await reserveFreeQa(userId, `concurrent-seed-${index}`);
      await commitFreeQaUsage({ reservationId: reservation.reservationId, attemptToken: reservation.attemptToken });
    }
    const results = await Promise.allSettled([reserveFreeQa(userId, 'concurrent-a'), reserveFreeQa(userId, 'concurrent-b')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'quota_exceeded', status: 429 });
  });

  it('失败释放预占并保留成本事件，不消耗可用次数', async () => {
    const userId = await createUser();
    const reservation = await reserveFreeQa(userId, 'failed-model');
    await releaseFreeQaReservation(reservation.reservationId, reservation.attemptToken, 'model_failed');
    const retried = await reserveFreeQa(userId, 'failed-model');
    expect(retried.reservationId).toBe(reservation.reservationId);
    expect(retried.status).toBe('reserved');
    await releaseFreeQaReservation(retried.reservationId, retried.attemptToken, 'model_failed_again');
    for (let index = 1; index <= 5; index += 1) {
      const next = await reserveFreeQa(userId, `after-failure-${index}`);
      await commitFreeQaUsage({ reservationId: next.reservationId, attemptToken: next.attemptToken });
    }
    const { data: events, error } = await admin.from('usage_events').select('event_kind,cost_cny,cost_status').eq('reservation_id', reservation.reservationId);
    expect(error).toBeNull();
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ event_kind: 'release', cost_cny: null, cost_status: 'unknown' })]));
  });

  it('同一 requestId 重试返回原预占，重复提交和释放保持幂等', async () => {
    const userId = await createUser();
    const first = await reserveFreeQa(userId, 'same-request');
    const replay = await reserveFreeQa(userId, 'same-request');
    expect(replay.reservationId).toBe(first.reservationId);
    expect(replay.replayed).toBe(true);
    const usage = { reservationId: first.reservationId, attemptToken: first.attemptToken };
    await commitFreeQaUsage(usage);
    await expect(commitFreeQaUsage(usage)).resolves.toBeUndefined();
    await expect(releaseFreeQaReservation(first.reservationId, first.attemptToken, 'late_failure')).resolves.toBeUndefined();
    const { count } = await admin.from('usage_reservations').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('request_id', 'same-request');
    expect(count).toBe(1);
  });

  it('记录 OCR、检索和重试成本，达到日预算后熔断免费生成', async () => {
    const userId = await createUser();
    await recordUsageCost({ userId, kind: 'ocr', inputTokens: 10, outputTokens: 0, costCny: 0.003 });
    await recordUsageCost({ userId, kind: 'retrieval', inputTokens: 0, outputTokens: 0, costCny: 0.004 });
    await recordUsageCost({ userId, kind: 'retry', inputTokens: 5, outputTokens: 2, costCny: 0.005 });
    await recordUsageCost({ userId, kind: 'model', inputTokens: null, outputTokens: null, costCny: null, reason: 'provider_usage_unavailable' });
    const { data: events, error } = await admin.from('usage_events').select('event_kind,input_tokens,output_tokens,cost_cny,cost_status').eq('user_id', userId);
    expect(error).toBeNull();
    expect(events).toHaveLength(4);
    expect(events).toContainEqual(expect.objectContaining({ event_kind: 'model', input_tokens: null, output_tokens: null, cost_cny: null, cost_status: 'unknown' }));
    await withEnv({ MODEL_DAILY_BUDGET_CNY: '0.01', MODEL_QA_MAX_COST_CNY: '0.001' }, async () => {
      await expect(reserveFreeQa(userId, 'budget-blocked')).rejects.toMatchObject({ code: 'budget_exceeded', status: 429 });
    });
  });

  it('Postgres 原子共享窗口跨客户端计数，anon 和 authenticated 不能执行限流 RPC', async () => {
    const userId = await createUser();
    const secondClient = createClient(url!, serviceKey!);
    const input = { p_user_id: userId, p_ip: '203.0.113.10', p_route: '/api/ask', p_category: 'qa', p_limit: 2, p_window_seconds: 60 };
    const call = (client: SupabaseClient) => client.rpc('check_api_rate_limit', input);
    expect((await call(admin)).data?.[0]).toMatchObject({ allowed: true, retry_after_seconds: 0 });
    expect((await call(secondClient)).data?.[0]).toMatchObject({ allowed: true, retry_after_seconds: 0 });
    const blocked = await call(admin);
    expect(blocked.error).toBeNull();
    expect(blocked.data?.[0].allowed).toBe(false);
    expect(blocked.data?.[0].retry_after_seconds).toBeGreaterThan(0);
    expect((await call(admin)).data?.[0].allowed).toBe(false);
    expect((await admin.rpc('check_api_rate_limit', { ...input, p_route: '/api/chat' })).data?.[0].allowed).toBe(true);
    const anon = createClient(url!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    expect((await anon.rpc('check_api_rate_limit', input)).error).not.toBeNull();
    const { error } = await anon.from('api_rate_limits').insert({ identity_type: 'user', identity: userId, route: '/api/ask', category: 'qa', window_start: new Date().toISOString(), request_count: 0 });
    expect(error).not.toBeNull();
  });

  it('active replay 只续租，committed 保存结果，过期 attempt 失去提交和释放所有权', async () => {
    const userId = await createUser();
    const first = await reserveFreeQa(userId, 'lease-owner');
    expect(first.attemptToken).toBeTruthy();
    const active = await reserveFreeQa(userId, 'lease-owner');
    expect(active).toMatchObject({ reservationId: first.reservationId, attemptToken: first.attemptToken, replayed: true, status: 'reserved' });
    expect(Date.parse(active.expiresAt)).toBeGreaterThanOrEqual(Date.parse(first.expiresAt));
    await expect(commitFreeQaUsage({ reservationId: first.reservationId, attemptToken: crypto.randomUUID() })).rejects.toThrow();
    await commitFreeQaUsage({ reservationId: first.reservationId, attemptToken: first.attemptToken, result: { kind: 'answer', message: '', claims: [{ text: '已保存', citations: [] }] } });
    const committed = await reserveFreeQa(userId, 'lease-owner');
    expect(committed).toMatchObject({ status: 'committed', replayed: true, result: { claims: [{ text: '已保存' }] } });
    const expiring = await reserveFreeQa(userId, 'expiring-attempt');
    await admin.from('usage_reservations').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', expiring.reservationId);
    const recovered = await reserveFreeQa(userId, 'expiring-attempt');
    expect(recovered.attemptToken).not.toBe(expiring.attemptToken);
    await expect(releaseFreeQaReservation(expiring.reservationId, expiring.attemptToken, 'stale')).rejects.toThrow();
  });

  it('provider_call_id 在执行前占槽，结束后完全重复事件仍幂等', async () => {
    const userId = await createUser();
    const reservation = await reserveFreeQa(userId, 'provider-events');
    const event = { userId, reservationId: reservation.reservationId, attemptToken: reservation.attemptToken, kind: 'retry' as const, inputTokens: 2, outputTokens: 1, costCny: 0.001, providerCallId: 'provider-1' };
    await beginUsageCall(event);
    await recordUsageCost(event);
    await recordUsageCost(event);
    await beginUsageCall({ ...event, providerCallId: 'provider-2' });
    await recordUsageCost({ ...event, providerCallId: 'provider-2' });
    const { data: events } = await admin.from('usage_events').select('provider_call_id').eq('reservation_id', reservation.reservationId).eq('event_kind', 'retry');
    expect(events).toHaveLength(2);
    await commitFreeQaUsage({ reservationId: reservation.reservationId, attemptToken: reservation.attemptToken });
    await expect(recordUsageCost(event)).resolves.toBeUndefined();
    await expect(beginUsageCall({ ...event, providerCallId: 'new-after-commit' })).rejects.toThrow();
  });

  it('跨用户共享全局预算，unknown 调用有独立硬上限', async () => {
    const firstUser = await createUser();
    const secondUser = await createUser();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    await admin.from('global_daily_budget').update({ reserved_cost_cny: 0, settled_cost_cny: 0, reserved_calls: 0, settled_calls: 0, unknown_calls: 0 }).eq('usage_date', today);
    await withEnv({ MODEL_DAILY_BUDGET_CNY: '0.01', MODEL_QA_MAX_COST_CNY: '0.008', MODEL_QA_MAX_PROVIDER_CALLS: '1' }, async () => {
      const results = await Promise.allSettled([reserveFreeQa(firstUser, 'global-a'), reserveFreeQa(secondUser, 'global-b')]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const winner = results.find((result) => result.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof reserveFreeQa>>>;
      await releaseFreeQaReservation(winner.value.reservationId, winner.value.attemptToken, 'test_complete');
    });
    await withEnv({ MODEL_UNKNOWN_CALL_LIMIT: '1' }, async () => {
      await recordUsageCost({ userId: firstUser, kind: 'model', inputTokens: null, outputTokens: null, costCny: null });
      await expect(recordUsageCost({ userId: secondUser, kind: 'model', inputTokens: null, outputTokens: null, costCny: null })).rejects.toMatchObject({ code: 'budget_exceeded', status: 429 });
    });
  });

  it('新 requestId 回收其他过期 attempt，并按原始日期和原始预留结算', async () => {
    const userId = await createUser();
    const original = await reserveFreeQa(userId, 'expired-other-request');
    const { data: stored } = await admin.from('usage_reservations').select('budget_date,reserved_cost_cny,reserved_calls').eq('id', original.reservationId).single();
    expect(stored).toMatchObject({ budget_date: original.usageDate });
    await admin.from('usage_reservations').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', original.reservationId);
    const replacement = await reserveFreeQa(userId, 'different-request');
    expect(replacement.status).toBe('reserved');
    const { data: expired } = await admin.from('usage_reservations').select('status').eq('id', original.reservationId).single();
    expect(expired?.status).toBe('released');
    const { data: counter } = await admin.from('usage_counters').select('reserved_count').eq('user_id', userId).eq('usage_date', original.usageDate).single();
    expect(counter?.reserved_count).toBe(1);
  });

  it('provider 调用从原预留转 settled，commit 不重复记录最后模型成本', async () => {
    const userId = await createUser();
    const reservation = await reserveFreeQa(userId, 'atomic-provider-settlement');
    const event = { userId, reservationId: reservation.reservationId, attemptToken: reservation.attemptToken, providerCallId: 'settle-1', kind: 'model' as const, inputTokens: 10, outputTokens: 5, costCny: 0.001 };
    await beginUsageCall(event);
    await recordUsageCost(event);
    const { data: before } = await admin.from('global_daily_budget').select('reserved_calls,settled_calls,settled_cost_cny').eq('usage_date', reservation.usageDate).single();
    await commitFreeQaUsage({ reservationId: reservation.reservationId, attemptToken: reservation.attemptToken, result: { kind: 'answer', claims: [] } });
    const { data: after } = await admin.from('global_daily_budget').select('reserved_calls,settled_calls,settled_cost_cny').eq('usage_date', reservation.usageDate).single();
    expect(after?.settled_calls).toBe(before?.settled_calls);
    expect(after?.settled_cost_cny).toBe(before?.settled_cost_cny);
    const { data: stored } = await admin.from('usage_reservations').select('reserved_calls').eq('id', reservation.reservationId).single();
    expect(after?.reserved_calls).toBe((before?.reserved_calls ?? 0) - ((stored?.reserved_calls ?? 1) - 1));
  });

  it('独立全局恢复有界回收不活跃用户的原始预算', async () => {
    const userId = await createUser();
    const reservation = await reserveFreeQa(userId, 'inactive-global-expiry');
    await admin.from('usage_reservations').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', reservation.reservationId);
    await expect(recoverExpiredUsage(1)).resolves.toBeGreaterThanOrEqual(1);
    const { data } = await admin.from('usage_reservations').select('status').eq('id', reservation.reservationId).single();
    expect(data?.status).toBe('released');
  });

  it('authenticated 只能读本人用量，不能执行限流或配额写 RPC', async () => {
    const email = `usage-rls-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    const userId = data.user.id;
    userIds.push(userId);
    await reserveFreeQa(userId, 'rls-select');
    const authenticated = createClient(url!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    await authenticated.auth.signInWithPassword({ email, password });
    const own = await authenticated.from('usage_reservations').select('id').eq('user_id', userId);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);
    const other = await authenticated.from('usage_reservations').select('id').neq('user_id', userId);
    expect(other.error).toBeNull();
    expect(other.data).toEqual([]);
    expect((await authenticated.rpc('check_api_rate_limit', { p_user_id: userId, p_ip: '203.0.113.1', p_route: '/api/ask', p_category: 'qa', p_limit: 1, p_window_seconds: 60 })).error).not.toBeNull();
    expect((await authenticated.rpc('reserve_free_qa', { p_user_id: userId, p_request_id: 'forbidden' })).error).not.toBeNull();
  });

  it('RLS 禁止认证客户端直接写用量表', async () => {
    const userId = await createUser();
    const { data: keyData } = await admin.from('usage_counters').select('usage_date').limit(1);
    expect(keyData).toBeDefined();
    const anon = createClient(url!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { error } = await anon.from('usage_counters').insert({ user_id: userId, usage_date: '2026-01-01', kind: 'free_qa' });
    expect(error).not.toBeNull();
  });
});
