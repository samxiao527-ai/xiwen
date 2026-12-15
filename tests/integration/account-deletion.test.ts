import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const { authState, adminFault } = vi.hoisted(() => ({
  authState: { userId: '' as string, email: '' as string },
  adminFault: { failOnTable: '' as string, failOnAuthDelete: false },
}));
vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => (authState.userId
      ? Promise.resolve({ id: authState.userId, email: authState.email })
      : Promise.reject(new UnauthorizedError())),
  };
});
vi.mock('@/lib/supabase/admin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/supabase/admin')>();
  return {
    createSupabaseAdminClient: () => {
      const client = original.createSupabaseAdminClient();
      if (!adminFault.failOnTable && !adminFault.failOnAuthDelete) return client;
      const target = adminFault.failOnTable;
      return new Proxy(client, {
        get(current, prop, receiver) {
          if (prop === 'from') {
            return (table: string) => {
              if (table !== target) return current.from(table);
              return {
                delete: () => {
                  throw new Error(`injected fault: ${target} delete failed`);
                },
              };
            };
          }
          if (prop === 'auth' && adminFault.failOnAuthDelete) {
            const auth = current.auth;
            return {
              ...auth,
              admin: {
                ...auth.admin,
                deleteUser: () => Promise.resolve({ data: { user: null }, error: new Error('injected fault: auth delete failed') }),
              },
            };
          }
          return Reflect.get(current, prop, receiver);
        },
      }) as typeof client;
    },
  };
});

import { POST as deleteAccountRoute } from '@/app/api/account/delete/route';
import { GET as downloadExportRoute, POST as createExportRoute } from '@/app/api/account/export/route';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

let admin: SupabaseClient;
let userId: string;
let userEmail: string;
let otherUserId: string;
let otherEmail: string;

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const get = (path: string) => new Request(`http://localhost${path}`);

async function createUser(prefix: string) {
  const email = `${prefix}-${crypto.randomUUID()}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  return { id: data.user.id, email };
}

async function seedStudentContent(ownerId: string) {
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: ownerId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '注销测试作文',
  }).select('id').single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay!.id, user_id: ownerId, revision_number: 1, input: { content: '正文'.repeat(50) }, origin: 'submitted',
  }).select('id').single();
  if (revisionError) throw revisionError;
  const { error: reportError } = await admin.from('reports').insert({
    revision_id: revision!.id, user_id: ownerId, status: 'complete', total_score: 15, max_score: 30,
    guide_version: 'language-literature-2021', report: { responses: [] },
  });
  if (reportError) throw reportError;

  const { data: conversation, error: conversationError } = await admin.from('conversations').insert({
    user_id: ownerId, title: '答疑对话', context: {},
  }).select('id').single();
  if (conversationError) throw conversationError;
  const { data: message, error: messageError } = await admin.from('messages').insert({
    conversation_id: conversation!.id, user_id: ownerId, role: 'user', content: '这个问题怎么改？', kind: 'question',
  }).select('id').single();
  if (messageError) throw messageError;
  const { error: attachmentError } = await admin.from('attachments').insert({
    user_id: ownerId, message_id: message!.id, conversation_id: conversation!.id,
    filename: '作文照片.jpg', mime_type: 'image/jpeg', size_bytes: 1024, extracted_text: '识别出的作文文字', status: 'ready',
  });
  if (attachmentError) throw attachmentError;

  const { data: memory, error: memoryError } = await admin.from('learning_memories').insert({
    user_id: ownerId, kind: 'explicit', category: 'writing_trait', content: '偏好短句', status: 'active',
  }).select('id').single();
  if (memoryError) throw memoryError;
  const { error: sourceError } = await admin.from('memory_sources').insert({
    memory_id: memory!.id, user_id: ownerId, essay_id: essay!.id,
  });
  if (sourceError) throw sourceError;

  const { data: task, error: taskError } = await admin.from('tasks').insert({
    user_id: ownerId, kind: 'grading', status: 'complete', idempotency_key: `seed-${crypto.randomUUID()}`,
  }).select('id').single();
  if (taskError) throw taskError;
  const { error: atrError } = await admin.from('analysis_task_revisions').insert({
    task_id: task!.id, user_id: ownerId, essay_id: essay!.id, revision_id: revision!.id, snapshot: {},
  });
  if (atrError) throw atrError;
  const { error: observationError } = await admin.from('essay_observations').insert({
    task_id: task!.id, user_id: ownerId, essay_id: essay!.id, dimension: 'analysis', observation: '论据薄弱', evidence: [],
  });
  if (observationError) throw observationError;

  const today = new Date().toISOString().slice(0, 10);
  const { error: counterError } = await admin.from('usage_counters').insert({
    user_id: ownerId, usage_date: today, kind: 'free_qa', reserved_count: 1,
  });
  if (counterError) throw counterError;
  const { data: reservation, error: reservationError } = await admin.from('usage_reservations').insert({
    user_id: ownerId, request_id: `seed-${crypto.randomUUID()}`, usage_date: today, budget_date: today,
    reserved_cost_cny: 0.01, reserved_calls: 1,
  }).select('id').single();
  if (reservationError) throw reservationError;
  const { error: eventError } = await admin.from('usage_events').insert({
    user_id: ownerId, reservation_id: reservation!.id, usage_date: today, event_kind: 'reserve',
  });
  if (eventError) throw eventError;
  const { error: rateError } = await admin.from('api_rate_limits').insert({
    identity_type: 'user', identity: ownerId, route: '/api/ask', category: 'qa',
    window_start: new Date().toISOString(), request_count: 3,
  });
  if (rateError) throw rateError;
  const { error: consentError } = await admin.from('consent_records').insert({
    user_id: ownerId, terms_version: CURRENT_TERMS_VERSION,
  });
  if (consentError) throw consentError;
  return { essayId: essay!.id as string };
}

const USER_TABLES = [
  'essays', 'essay_revisions', 'reports', 'conversations', 'messages', 'attachments',
  'learning_memories', 'memory_sources', 'tasks', 'analysis_task_revisions', 'essay_observations',
  'usage_counters', 'usage_reservations', 'usage_events', 'consent_records', 'account_exports',
] as const;

async function countByUser(table: string, ownerId: string) {
  const { count, error } = await admin.from(table).select('*', { count: 'exact', head: true }).eq('user_id', ownerId);
  if (error) throw error;
  return count ?? 0;
}

describe.skipIf(!enabled)('账号注销与数据导出 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await createUser('delete');
    userId = first.id;
    userEmail = first.email;
    const second = await createUser('delete-other');
    otherUserId = second.id;
    otherEmail = second.email;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId).catch(() => undefined);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId).catch(() => undefined);
  });

  beforeEach(() => {
    adminFault.failOnTable = '';
    adminFault.failOnAuthDelete = false;
    authState.userId = userId;
    authState.email = userEmail;
  });

  it('未登录时注销与导出一律 401', async () => {
    authState.userId = '';
    expect((await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: userEmail }))).status).toBe(401);
    expect((await createExportRoute(post('/api/account/export'))).status).toBe(401);
    expect((await downloadExportRoute(get('/api/account/export?id=00000000-0000-0000-0000-000000000000'))).status).toBe(401);
  });

  it('注销必须二次确认：缺确认、确认串错误或邮箱不符均拒绝且不动数据', async () => {
    await seedStudentContent(userId);
    const before = await countByUser('essays', userId);
    expect(before).toBeGreaterThanOrEqual(1);

    const missing = await deleteAccountRoute(post('/api/account/delete'));
    expect(missing.status).toBe(400);
    const wrong = await deleteAccountRoute(post('/api/account/delete', { confirmation: '确认', email: userEmail }));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toContain('DELETE');
    const wrongEmail = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: otherEmail }));
    expect(wrongEmail.status).toBe(400);

    expect(await countByUser('essays', userId)).toBe(before);
    const { data: jobs } = await admin.from('account_deletion_jobs').select('id').eq('user_id', userId);
    expect(jobs).toEqual([]);
  });

  it('导出本人作文、报告、改写记录与订单，下载需再次鉴权且短时效', async () => {
    const { error: orderError } = await admin.from('orders').insert({
      user_id: userId, sku: 'single_report', amount_cents: 9900, status: 'paid',
      provider: 'fake', provider_order_id: `fake-${crypto.randomUUID()}`, idempotency_key: `seed-${crypto.randomUUID()}`,
      paid_at: new Date().toISOString(),
    });
    expect(orderError).toBeNull();

    const created = await createExportRoute(post('/api/account/export'));
    expect(created.status).toBe(200);
    const { exportId, downloadUrl, expiresAt } = await created.json();
    expect(exportId).toBeTruthy();
    expect(downloadUrl).toContain(`/api/account/export?id=${exportId}`);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());

    const download = await downloadExportRoute(get(downloadUrl));
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toContain('attachment');
    expect(download.headers.get('cache-control')).toContain('no-store');
    const payload = await download.json();
    expect(payload.account.email).toBe(userEmail);
    const order = payload.orders.find((item: { sku: string }) => item.sku === 'single_report');
    expect(order).toBeTruthy();
    // 支付记录仅导出必要字段，不含渠道单号、幂等键等内部字段，更不含作文内容。
    expect(Object.keys(order).sort()).toEqual(['amountCents', 'createdAt', 'currency', 'id', 'paidAt', 'provider', 'sku', 'status']);
    expect(order.amountCents).toBe(9900);
    const essay = payload.essays.find((item: { id: string }) => item.title === '注销测试作文');
    expect(essay).toBeTruthy();
    expect(essay.revisions.length).toBeGreaterThanOrEqual(1);
    expect(essay.revisions[0].input.content).toContain('正文');
    expect(payload.reports.length).toBeGreaterThanOrEqual(1);

    authState.userId = otherUserId;
    authState.email = otherEmail;
    const foreign = await downloadExportRoute(get(downloadUrl));
    expect(foreign.status).toBe(404);
    authState.userId = userId;
    authState.email = userEmail;

    const { error: expiredError } = await admin.from('account_exports').insert({
      user_id: userId, expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    expect(expiredError).toBeNull();
    const { data: expiredRow } = await admin.from('account_exports')
      .select('id').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).single();
    const expired = await downloadExportRoute(get(`/api/account/export?id=${expiredRow!.id}`));
    expect(expired.status).toBe(410);

    expect((await downloadExportRoute(get('/api/account/export'))).status).toBe(400);
  });

  it('确认后注销删除全部学生内容并写审计日志，他人数据不受影响', async () => {
    await seedStudentContent(otherUserId);
    const otherCounts: Record<string, number> = {};
    for (const table of USER_TABLES) otherCounts[table] = await countByUser(table, otherUserId);
    const { count: otherRateCount } = await admin.from('api_rate_limits')
      .select('*', { count: 'exact', head: true }).eq('identity_type', 'user').eq('identity', otherUserId);

    const response = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: userEmail }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.deleted).toBe(true);
    expect(body.summary.essays).toBeGreaterThanOrEqual(1);

    for (const table of USER_TABLES) {
      expect(await countByUser(table, userId)).toBe(0);
    }
    const { count: myRateCount } = await admin.from('api_rate_limits')
      .select('*', { count: 'exact', head: true }).eq('identity_type', 'user').eq('identity', userId);
    expect(myRateCount).toBe(0);

    const { data: authUser, error: authError } = await admin.auth.admin.getUserById(userId);
    expect(authError).toBeTruthy();
    expect(authUser.user).toBeNull();

    const { data: job } = await admin.from('account_deletion_jobs')
      .select('status, steps').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).single();
    expect(job!.status).toBe('complete');
    const steps = job!.steps as Record<string, { status: string; detail?: { cascades?: string[]; retained?: string[] } }>;
    expect(steps.revoke_entitlements.status).toBe('complete');
    expect(steps.delete_content.status).toBe('complete');
    expect(steps.delete_auth_user.status).toBe('complete');
    // 审计必须如实区分：级联删除的表 vs 断联留存(payment_events 为 on delete set null)。
    expect(steps.delete_auth_user.detail?.cascades).not.toContain('payment_events');
    expect(steps.delete_auth_user.detail?.retained).toContain('payment_events');

    const { data: audits } = await admin.from('account_audit_log').select('action').eq('user_id', userId);
    const actions = audits!.map((row) => row.action);
    expect(actions).toContain('deletion_requested');
    expect(actions).toContain('deletion_completed');
    expect(actions).toContain('export_created');

    for (const table of USER_TABLES) {
      expect(await countByUser(table, otherUserId)).toBe(otherCounts[table]);
    }
    const { count: otherRateAfter } = await admin.from('api_rate_limits')
      .select('*', { count: 'exact', head: true }).eq('identity_type', 'user').eq('identity', otherUserId);
    expect(otherRateAfter).toBe(otherRateCount);
  });

  it('已有进行中的注销任务时重复请求返回 409,且活跃用户最多一条进行中任务', async () => {
    const fifth = await createUser('delete-conflict');
    authState.userId = fifth.id;
    authState.email = fifth.email;
    try {
      const { error: runningError } = await admin.from('account_deletion_jobs')
        .insert({ user_id: fifth.id, status: 'running' });
      expect(runningError).toBeNull();

      const conflict = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: fifth.email }));
      expect(conflict.status).toBe(409);

      // 部分唯一索引兜底:同一用户不允许第二条进行中任务,无论并发时序如何。
      const { error: duplicateError } = await admin.from('account_deletion_jobs')
        .insert({ user_id: fifth.id, status: 'failed' });
      expect(duplicateError).toBeTruthy();

      const { data: authUser } = await admin.auth.admin.getUserById(fifth.id);
      expect(authUser.user).not.toBeNull();
    } finally {
      await admin.from('account_deletion_jobs').delete().eq('user_id', fifth.id);
      await admin.auth.admin.deleteUser(fifth.id).catch(() => undefined);
    }
  });

  it('删除 Auth 账号步失败后续跑,摘要从已完成步骤回填', async () => {
    const fourth = await createUser('delete-auth-step');
    authState.userId = fourth.id;
    authState.email = fourth.email;
    await seedStudentContent(fourth.id);

    adminFault.failOnAuthDelete = true;
    const failed = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: fourth.email }));
    expect(failed.status).toBe(500);
    adminFault.failOnAuthDelete = false;

    const { data: failedJob } = await admin.from('account_deletion_jobs')
      .select('status, steps').eq('user_id', fourth.id).order('created_at', { ascending: false }).limit(1).single();
    expect(failedJob!.status).toBe('failed');
    const failedSteps = failedJob!.steps as Record<string, { status: string }>;
    expect(failedSteps.delete_content.status).toBe('complete');
    expect(failedSteps.delete_auth_user.status).toBe('failed');

    const resumed = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: fourth.email }));
    expect(resumed.status).toBe(200);
    const body = await resumed.json();
    expect(body.summary.essays).toBeGreaterThanOrEqual(1);
    const { data: goneUser, error: goneError } = await admin.auth.admin.getUserById(fourth.id);
    expect(goneError).toBeTruthy();
    expect(goneUser.user).toBeNull();
  });

  it('删除中途失败可恢复：任务记录失败状态，重试后完成全部步骤', async () => {
    const third = await createUser('delete-resume');
    authState.userId = third.id;
    authState.email = third.email;
    await seedStudentContent(third.id);

    adminFault.failOnTable = 'reports';
    const failed = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: third.email }));
    expect(failed.status).toBe(500);
    adminFault.failOnTable = '';

    const { data: failedJob } = await admin.from('account_deletion_jobs')
      .select('status, error, steps').eq('user_id', third.id).order('created_at', { ascending: false }).limit(1).single();
    expect(failedJob!.status).toBe('failed');
    expect(failedJob!.error).toContain('injected fault');
    expect((failedJob!.steps as Record<string, { status: string }>).delete_content.status).toBe('failed');
    const { data: stillThere } = await admin.auth.admin.getUserById(third.id);
    expect(stillThere.user).not.toBeNull();
    expect(await countByUser('essays', third.id)).toBeGreaterThanOrEqual(1);

    const resumed = await deleteAccountRoute(post('/api/account/delete', { confirmation: 'DELETE', email: third.email }));
    expect(resumed.status).toBe(200);
    for (const table of USER_TABLES) {
      expect(await countByUser(table, third.id)).toBe(0);
    }
    const { data: doneJob } = await admin.from('account_deletion_jobs')
      .select('status, steps').eq('user_id', third.id).order('created_at', { ascending: false }).limit(1).single();
    expect(doneJob!.status).toBe('complete');
    const { data: goneUser, error: goneError } = await admin.auth.admin.getUserById(third.id);
    expect(goneError).toBeTruthy();
    expect(goneUser.user).toBeNull();
  });
});
