import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import {
  commitReportCredit,
  attachReportToReservation,
  getReportCreditBalance,
  grantReportCredits,
  listFullAccessReportIds,
  recoverExpiredReportCredits,
  releaseReportCredit,
  requireReportAccess,
  reserveAnyReportCredit,
  reserveReportCredit,
  revokeReportCredits,
} from '@/lib/entitlements/service';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);
let admin: SupabaseClient;
const userIds: string[] = [];

async function createUser() {
  const { data, error } = await admin.auth.admin.createUser({ email: `entitlement-${crypto.randomUUID()}@example.test`, email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  return data.user.id;
}

async function seedReport(userId: string, status: 'pending' | 'complete' | 'failed' = 'pending') {
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '权益测试作文',
  }).select().single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: userId, revision_number: 1, input: { content: '正文'.repeat(50) },
  }).select().single();
  if (revisionError) throw revisionError;
  const complete = status === 'complete';
  const { data: report, error: reportError } = await admin.from('reports').insert({
    revision_id: revision.id,
    user_id: userId,
    status,
    guide_version: 'language-literature-2021',
    total_score: complete ? 15 : null,
    max_score: complete ? 30 : null,
    report: complete ? { responses: [], suggestions: [], nextTime: '继续。' } : null,
    error: status === 'failed' ? '生成未通过完整性校验' : null,
  }).select().single();
  if (reportError) throw reportError;
  return report.id as string;
}

async function seedGrant(userId: string, options: { kind?: 'single_report' | 'bundle_8_reports_90d'; total?: number; expiresAt?: string | null; orderId?: string } = {}) {
  const total = options.total ?? (options.kind === 'bundle_8_reports_90d' ? 8 : 1);
  return grantReportCredits({
    userId,
    orderId: options.orderId ?? `order-${crypto.randomUUID()}`,
    kind: options.kind ?? (total === 1 ? 'single_report' : 'bundle_8_reports_90d'),
    totalCredits: total,
    expiresAt: options.expiresAt === undefined ? null : options.expiresAt,
  });
}

describe.skipIf(!enabled)('权益账本', () => {
  beforeAll(() => { admin = createClient(url!, serviceKey!); });
  afterAll(async () => { await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id))); });

  it('单篇只能成功核销一次', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { total: 1 });
    const reportId = await seedReport(userId, 'complete');
    const reservation = await reserveReportCredit(userId, grant.orderId, 'single-1');
    await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    await expect(reserveReportCredit(userId, grant.orderId, 'single-2')).rejects.toMatchObject({ name: 'EntitlementError', code: 'no_credit', status: 402 });
    await expect(reserveAnyReportCredit(userId, 'single-3')).rejects.toMatchObject({ code: 'no_credit', status: 402 });
  });

  it('套餐最多 8 次，第 9 次拒绝', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8, expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString() });
    for (let index = 1; index <= 8; index += 1) {
      const reportId = await seedReport(userId, 'complete');
      const reservation = await reserveAnyReportCredit(userId, `bundle-${index}`);
      expect(reservation.orderId).toBe(grant.orderId);
      await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
    }
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    await expect(reserveAnyReportCredit(userId, 'bundle-9')).rejects.toMatchObject({ code: 'no_credit', status: 402 });
  });

  it('90 天到期后拒绝新预占，已核销报告仍可查看', async () => {
    const userId = await createUser();
    const expired = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8, expiresAt: new Date(Date.now() - 1_000).toISOString() });
    await expect(reserveReportCredit(userId, expired.orderId, 'expired-1')).rejects.toMatchObject({ code: 'grant_expired', status: 402 });
    await expect(reserveAnyReportCredit(userId, 'expired-2')).rejects.toMatchObject({ code: 'no_credit', status: 402 });

    const active = await seedGrant(userId, { total: 1, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    const reportId = await seedReport(userId, 'complete');
    const reservation = await reserveReportCredit(userId, active.orderId, 'expire-after-commit');
    await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
    await admin.from('entitlement_grants').update({ expires_at: new Date(Date.now() - 1_000).toISOString() }).eq('id', active.grantId);
    await expect(requireReportAccess(userId, reportId)).resolves.toBeUndefined();
    await expect(reserveAnyReportCredit(userId, 'expired-3')).rejects.toMatchObject({ code: 'no_credit', status: 402 });
  });

  it('同一 requestId 重试不重复扣，重放返回原预占', async () => {
    const userId = await createUser();
    await seedGrant(userId, { total: 2, kind: 'bundle_8_reports_90d' });
    const first = await reserveAnyReportCredit(userId, 'same-request');
    const replay = await reserveAnyReportCredit(userId, 'same-request');
    expect(replay.reservationId).toBe(first.reservationId);
    expect(replay.attemptToken).toBe(first.attemptToken);
    expect(replay.replayed).toBe(true);
    const reportId = await seedReport(userId, 'complete');
    await commitReportCredit(first.reservationId, first.attemptToken, reportId);
    const committedReplay = await reserveAnyReportCredit(userId, 'same-request');
    expect(committedReplay.status).toBe('committed');
    expect(committedReplay.replayed).toBe(true);
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(1);
    const { count } = await admin.from('report_credit_reservations').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('request_id', 'same-request');
    expect(count).toBe(1);
    const { count: ledgerCommits } = await admin.from('entitlement_ledger').select('id', { count: 'exact', head: true }).eq('reservation_id', first.reservationId).eq('event_kind', 'commit');
    expect(ledgerCommits).toBe(1);
  });

  it('失败释放返还次数，账本记录机器可读原因', async () => {
    const userId = await createUser();
    await seedGrant(userId, { total: 1 });
    const reservation = await reserveAnyReportCredit(userId, 'fail-1');
    await releaseReportCredit(reservation.reservationId, reservation.attemptToken, 'grading_failed');
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(1);
    const secondAttempt = await reserveAnyReportCredit(userId, 'fail-1');
    expect(secondAttempt.reservationId).toBe(reservation.reservationId);
    expect(secondAttempt.replayed).toBe(false);
    expect(secondAttempt.attemptToken).not.toBe(reservation.attemptToken);
    await releaseReportCredit(secondAttempt.reservationId, secondAttempt.attemptToken, 'integrity_failed');
    const { data: events, error } = await admin.from('entitlement_ledger').select('event_kind,reason').eq('reservation_id', reservation.reservationId).order('id');
    expect(error).toBeNull();
    expect(events).toEqual([
      { event_kind: 'reserve', reason: null },
      { event_kind: 'release', reason: 'grading_failed' },
      { event_kind: 'reserve', reason: null },
      { event_kind: 'release', reason: 'integrity_failed' },
    ]);
    await expect(releaseReportCredit(reservation.reservationId, reservation.attemptToken, 'Bad Reason!')).rejects.toMatchObject({ code: 'invalid_reason', status: 400 });
  });

  it('退款回收剩余次数，已核销报告不受影响', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8 });
    const reportId = await seedReport(userId, 'complete');
    const committed = await reserveAnyReportCredit(userId, 'refund-committed');
    await commitReportCredit(committed.reservationId, committed.attemptToken, reportId);
    const active = await reserveAnyReportCredit(userId, 'refund-active');
    await revokeReportCredits(grant.orderId, 'refund_succeeded');
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    await expect(reserveAnyReportCredit(userId, 'refund-new')).rejects.toMatchObject({ code: 'no_credit', status: 402 });
    await expect(requireReportAccess(userId, reportId)).resolves.toBeUndefined();
    // 退款时在途的预占仍可提交（报告交付即核销），但不能再释放回余额。
    await commitReportCredit(active.reservationId, active.attemptToken, await seedReport(userId, 'complete'));
    await revokeReportCredits(grant.orderId, 'refund_succeeded');
    const { count } = await admin.from('entitlement_ledger').select('id', { count: 'exact', head: true }).eq('grant_id', grant.grantId).eq('event_kind', 'revoke');
    expect(count).toBe(1);
  });

  it('并发预占最后一个次数只有一次成功', async () => {
    const userId = await createUser();
    await seedGrant(userId, { total: 1 });
    const results = await Promise.allSettled([reserveAnyReportCredit(userId, 'race-a'), reserveAnyReportCredit(userId, 'race-b')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'no_credit', status: 402 });
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
  });

  it('commit 绑定最终 reportId：幂等、防串报告、防过期 attempt', async () => {
    const userId = await createUser();
    await seedGrant(userId, { total: 2, kind: 'bundle_8_reports_90d' });
    const first = await reserveAnyReportCredit(userId, 'bind-a');
    const second = await reserveAnyReportCredit(userId, 'bind-b');
    const reportA = await seedReport(userId, 'complete');
    const reportB = await seedReport(userId, 'complete');
    await expect(commitReportCredit(first.reservationId, crypto.randomUUID(), reportA)).rejects.toMatchObject({ code: 'attempt_conflict', status: 409 });
    await commitReportCredit(first.reservationId, first.attemptToken, reportA);
    await expect(commitReportCredit(first.reservationId, first.attemptToken, reportA)).resolves.toBeUndefined();
    await expect(commitReportCredit(first.reservationId, first.attemptToken, reportB)).rejects.toMatchObject({ code: 'report_mismatch', status: 409 });
    await expect(commitReportCredit(second.reservationId, second.attemptToken, reportA)).rejects.toMatchObject({ code: 'report_already_bound', status: 409 });
    const otherUser = await createUser();
    const foreignReport = await seedReport(otherUser, 'complete');
    await expect(commitReportCredit(second.reservationId, second.attemptToken, foreignReport)).rejects.toMatchObject({ code: 'report_mismatch', status: 409 });
    await commitReportCredit(second.reservationId, second.attemptToken, reportB);
  });

  it('过期预占由回收释放；报告已完成的过期预占自动核销', async () => {
    const userId = await createUser();
    await seedGrant(userId, { total: 2, kind: 'bundle_8_reports_90d' });
    const abandoned = await reserveAnyReportCredit(userId, 'expire-abandoned');
    const delivered = await reserveAnyReportCredit(userId, 'expire-delivered');
    const deliveredReport = await seedReport(userId, 'complete');
    const { error: bindError } = await admin.from('report_credit_reservations').update({ report_id: deliveredReport }).eq('id', delivered.reservationId);
    expect(bindError).toBeNull();
    const past = new Date(Date.now() - 1_000).toISOString();
    await admin.from('report_credit_reservations').update({ expires_at: past }).in('id', [abandoned.reservationId, delivered.reservationId]);
    await expect(recoverExpiredReportCredits(10)).resolves.toBeGreaterThanOrEqual(2);
    const { data: rows } = await admin.from('report_credit_reservations').select('id,status').in('id', [abandoned.reservationId, delivered.reservationId]);
    const statusById = new Map((rows ?? []).map((row) => [row.id, row.status]));
    expect(statusById.get(abandoned.reservationId)).toBe('released');
    expect(statusById.get(delivered.reservationId)).toBe('committed');
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(1);
  });

  it('requireReportAccess：本人已核销放行，无绑定 402，跨用户 404，失败报告本人可看', async () => {
    const userId = await createUser();
    const otherUser = await createUser();
    await seedGrant(userId, { total: 1 });
    const reportId = await seedReport(userId, 'complete');
    await expect(requireReportAccess(userId, reportId)).rejects.toMatchObject({ name: 'ReportAccessError', code: 'payment_required' });
    const reservation = await reserveAnyReportCredit(userId, 'access-1');
    await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
    await expect(requireReportAccess(userId, reportId)).resolves.toBeUndefined();
    await expect(requireReportAccess(otherUser, reportId)).rejects.toMatchObject({ code: 'not_found' });
    await expect(requireReportAccess(userId, crypto.randomUUID())).rejects.toMatchObject({ code: 'not_found' });

    const failedReport = await seedReport(userId, 'failed');
    await expect(requireReportAccess(userId, failedReport)).rejects.toMatchObject({ code: 'payment_required' });
    const { error: bindError } = await admin.from('report_credit_reservations').insert({
      user_id: userId, grant_id: (await getReportCreditBalance(userId)).grants[0].grantId,
      order_id: (await getReportCreditBalance(userId)).grants[0].orderId,
      request_id: 'access-failed', status: 'released', release_reason: 'grading_failed', report_id: failedReport,
    });
    expect(bindError).toBeNull();
    await expect(requireReportAccess(userId, failedReport)).resolves.toBeUndefined();
  });

  it('批量完整权限与单篇闸门一致：reserved/committed 放行，released 与他人排除', async () => {
    const userId = await createUser();
    const otherUser = await createUser();
    await seedGrant(userId, { total: 4 });
    const reservedReport = await seedReport(userId, 'complete');
    const committedReport = await seedReport(userId, 'complete');
    const releasedReport = await seedReport(userId, 'complete');
    const failedReleasedReport = await seedReport(userId, 'failed');
    const foreignReport = await seedReport(otherUser, 'complete');

    const reserved = await reserveAnyReportCredit(userId, `batch-reserved-${crypto.randomUUID()}`);
    await attachReportToReservation(reserved.reservationId, reserved.attemptToken, reservedReport);
    const committed = await reserveAnyReportCredit(userId, `batch-committed-${crypto.randomUUID()}`);
    await commitReportCredit(committed.reservationId, committed.attemptToken, committedReport);
    const released = await reserveAnyReportCredit(userId, `batch-released-${crypto.randomUUID()}`);
    await attachReportToReservation(released.reservationId, released.attemptToken, releasedReport);
    await releaseReportCredit(released.reservationId, released.attemptToken, 'integrity_failed');
    const failedReleased = await reserveAnyReportCredit(userId, `batch-failed-${crypto.randomUUID()}`);
    await attachReportToReservation(failedReleased.reservationId, failedReleased.attemptToken, failedReleasedReport);
    await releaseReportCredit(failedReleased.reservationId, failedReleased.attemptToken, 'grading_failed');

    const ids = [reservedReport, committedReport, releasedReport, failedReleasedReport, foreignReport];
    const allowed = await listFullAccessReportIds(admin, userId, ids);
    expect([...allowed].sort()).toEqual([reservedReport, committedReport].sort());
    await expect(requireReportAccess(userId, reservedReport, admin)).resolves.toBeUndefined();
    await expect(requireReportAccess(userId, committedReport, admin)).resolves.toBeUndefined();
    await expect(requireReportAccess(userId, releasedReport, admin)).rejects.toMatchObject({ code: 'payment_required' });
    await expect(requireReportAccess(userId, failedReleasedReport, admin)).resolves.toBeUndefined();
    await expect(requireReportAccess(userId, foreignReport, admin)).rejects.toMatchObject({ code: 'not_found' });
    expect(allowed.has(failedReleasedReport)).toBe(false);
    expect(allowed.has(foreignReport)).toBe(false);
    expect(await listFullAccessReportIds(admin, userId, [])).toEqual(new Set());
  });

  it('grant 按 orderId 幂等，重复发放不翻倍', async () => {
    const userId = await createUser();
    const orderId = `order-${crypto.randomUUID()}`;
    const first = await seedGrant(userId, { total: 8, kind: 'bundle_8_reports_90d', orderId });
    const second = await grantReportCredits({ userId, orderId, kind: 'bundle_8_reports_90d', totalCredits: 8, expiresAt: null });
    expect(second.grantId).toBe(first.grantId);
    expect(second.replayed).toBe(true);
    const { count } = await admin.from('entitlement_ledger').select('id', { count: 'exact', head: true }).eq('grant_id', first.grantId).eq('event_kind', 'grant');
    expect(count).toBe(1);
    const otherUser = await createUser();
    await expect(grantReportCredits({ userId: otherUser, orderId, kind: 'bundle_8_reports_90d', totalCredits: 8, expiresAt: null })).rejects.toMatchObject({ code: 'order_mismatch', status: 409 });
  });

  it('客户端不能写权益表，也不能执行权益 RPC', async () => {
    const email = `entitlement-rls-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    userIds.push(data.user.id);
    const userId = data.user.id;
    const grant = await seedGrant(userId, { total: 1 });
    const reservation = await reserveAnyReportCredit(userId, 'rls-1');
    const authenticated = createClient(url!, anonKey!);
    await authenticated.auth.signInWithPassword({ email, password });
    const ownGrants = await authenticated.from('entitlement_grants').select('id,total_credits').eq('user_id', userId);
    expect(ownGrants.error).toBeNull();
    expect(ownGrants.data).toHaveLength(1);
    const ownReservations = await authenticated.from('report_credit_reservations').select('id').eq('user_id', userId);
    expect(ownReservations.data).toHaveLength(1);
    const forged = await authenticated.from('entitlement_grants').insert({ user_id: userId, order_id: 'forged', kind: 'single_report', total_credits: 1 });
    expect(forged.error).not.toBeNull();
    const inflated = await authenticated.from('entitlement_grants').update({ total_credits: 100 }).eq('id', grant.grantId).select();
    expect(inflated.error).not.toBeNull();
    const ledgerWrite = await authenticated.from('entitlement_ledger').insert({ user_id: userId, event_kind: 'grant' });
    expect(ledgerWrite.error).not.toBeNull();
    expect((await authenticated.rpc('reserve_report_credit', { p_user_id: userId, p_order_id: grant.orderId, p_request_id: 'forbidden' })).error).not.toBeNull();
    expect((await authenticated.rpc('commit_report_credit', { p_reservation_id: reservation.reservationId, p_attempt_token: reservation.attemptToken, p_report_id: crypto.randomUUID() })).error).not.toBeNull();
    expect((await authenticated.rpc('grant_report_credits', { p_user_id: userId, p_order_id: 'forged-2', p_kind: 'single_report', p_total_credits: 1 })).error).not.toBeNull();
    const other = createClient(url!, anonKey!);
    const otherRead = await other.from('entitlement_grants').select('id').eq('user_id', userId);
    expect(otherRead.data).toEqual([]);
    const anon = createClient(url!, anonKey!);
    expect((await anon.rpc('reserve_report_credit', { p_user_id: userId, p_order_id: grant.orderId, p_request_id: 'forbidden-anon' })).error).not.toBeNull();
  });
});

describe.skipIf(!enabled)('权益账本 · 退款与释放一致性（终审修复）', () => {
  beforeAll(() => { admin = createClient(url!, serviceKey!); });
  afterAll(async () => { await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id))); });

  it('退款后在途预占被释放时不复活余额', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8 });
    const active = await reserveAnyReportCredit(userId, 'revoke-release');
    await revokeReportCredits(grant.orderId, 'refund_succeeded');
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(0);
    await releaseReportCredit(active.reservationId, active.attemptToken, 'grading_failed');
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    await expect(reserveAnyReportCredit(userId, 'revoke-release-2')).rejects.toMatchObject({ code: 'no_credit', status: 402 });
  });

  it('退款后过期预占被回收释放时同样不复活余额', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8 });
    const active = await reserveAnyReportCredit(userId, 'revoke-expire');
    await revokeReportCredits(grant.orderId, 'refund_succeeded');
    await admin.from('report_credit_reservations').update({ expires_at: new Date(Date.now() - 1_000).toISOString() }).eq('id', active.reservationId);
    await expect(recoverExpiredReportCredits(10)).resolves.toBeGreaterThanOrEqual(1);
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    const { data: row } = await admin.from('report_credit_reservations').select('status').eq('id', active.reservationId).single();
    expect(row?.status).toBe('released');
  });

  it('退款后在途预占提交仍核销（报告已交付），余额不变', async () => {
    const userId = await createUser();
    const grant = await seedGrant(userId, { kind: 'bundle_8_reports_90d', total: 8 });
    const active = await reserveAnyReportCredit(userId, 'revoke-commit');
    await revokeReportCredits(grant.orderId, 'refund_succeeded');
    const reportId = await seedReport(userId, 'complete');
    await commitReportCredit(active.reservationId, active.attemptToken, reportId);
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    expect(balance.grants[0]).toMatchObject({ committedCredits: 1, revokedCredits: 7 });
  });
});
