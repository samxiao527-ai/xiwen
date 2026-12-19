import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingReport } from '@/lib/grading/schema';
import { getReportCreditBalance, grantReportCredits } from '@/lib/entitlements/service';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const { authState, grade } = vi.hoisted(() => ({
  authState: { userId: '' as string },
  grade: vi.fn(),
}));
vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => (authState.userId
      ? Promise.resolve({ id: authState.userId, email: 'student@example.test' })
      : Promise.reject(new UnauthorizedError())),
  };
});
vi.mock('@/lib/grading/service', () => ({ gradeEssay: grade }));

import { POST as postReport } from '@/app/api/reports/route';
import { GET as getReport } from '@/app/api/reports/[id]/route';
import { POST as runTaskRoute } from '@/app/api/tasks/[id]/run/route';
import { POST as retryTaskRoute } from '@/app/api/tasks/[id]/retry/route';
import { POST as cancelTaskRoute } from '@/app/api/tasks/[id]/cancel/route';
import { createTask } from '@/lib/tasks/runner';
import { reserveAnyReportCredit } from '@/lib/entitlements/service';

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};

const gradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;
const userIds: string[] = [];

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function createUser(label: string) {
  const { data, error } = await admin.auth.admin.createUser({ email: `paid-${label}-${crypto.randomUUID()}@example.test`, email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  return data.user.id;
}

async function seedGrant(total: number, kind: 'single_report' | 'bundle_8_reports_90d' = 'bundle_8_reports_90d') {
  return grantReportCredits({ userId, orderId: `order-${crypto.randomUUID()}`, kind, totalCredits: total, expiresAt: null });
}

async function seedUnboundReport(owner: string, status: 'complete' | 'failed' = 'complete') {
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: owner, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '未绑定报告作文',
  }).select().single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: owner, revision_number: 1, input: { content: '正文'.repeat(50) },
  }).select().single();
  if (revisionError) throw revisionError;
  const complete = status === 'complete';
  const { data: seeded, error: reportError } = await admin.from('reports').insert({
    revision_id: revision.id, user_id: owner, status, guide_version: 'language-literature-2021',
    total_score: complete ? 18 : null, max_score: complete ? 30 : null,
    report: complete ? { responses: [], suggestions: [], nextTime: '继续。' } : null,
    error: complete ? null : '生成未通过完整性校验',
  }).select().single();
  if (reportError) throw reportError;
  return seeded.id as string;
}

async function countRows(table: string, owner: string) {
  const { count } = await admin.from(table).select('id', { count: 'exact', head: true }).eq('user_id', owner);
  return count ?? 0;
}

describe.skipIf(!enabled)('付费报告权益闸门', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    otherUserId = await createUser('other');
  });

  beforeEach(async () => {
    // 每个用例独立用户：权益余额在测试间完全隔离。
    userId = await createUser('owner');
    authState.userId = userId;
    grade.mockReset();
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id)));
  });

  it('无权益提交批改返回 402，不建作文、报告或任务', async () => {
    const essaysBefore = await countRows('essays', userId);
    const response = await postReport(post('/api/reports', gradingInput));
    expect(response.status).toBe(402);
    expect((await response.json()).error).toContain('权益');
    expect(await countRows('essays', userId)).toBe(essaysBefore);
    expect(await countRows('reports', userId)).toBe(0);
    expect(await countRows('tasks', userId)).toBe(0);
    expect(grade).not.toHaveBeenCalled();
  });

  it('无权益时带幂等键提交同样 402，不创建任务', async () => {
    const response = await postReport(post('/api/reports', { ...gradingInput, idempotencyKey: `paid-${crypto.randomUUID()}` }));
    expect(response.status).toBe(402);
    expect(await countRows('tasks', userId)).toBe(0);
  });

  it('单篇权益：提交成功核销一次并绑定报告，第二次提交 402', async () => {
    await seedGrant(1, 'single_report');
    const response = await postReport(post('/api/reports', gradingInput));
    expect(response.status).toBe(200);
    const body = await response.json();
    const { data: reservation } = await admin.from('report_credit_reservations')
      .select('status,report_id').eq('user_id', userId).eq('report_id', body.reportId).single();
    expect(reservation).toMatchObject({ status: 'committed', report_id: body.reportId });
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
    const second = await postReport(post('/api/reports', gradingInput));
    expect(second.status).toBe(402);
  });

  it('批改失败自动返还次数，失败报告本人可读', async () => {
    await seedGrant(1, 'single_report');
    grade.mockRejectedValueOnce(new Error('评分引用核验失败'));
    const failed = await postReport(post('/api/reports', gradingInput));
    expect(failed.status).toBe(502);
    const failedBody = await failed.json();
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(1);
    const { data: reservation } = await admin.from('report_credit_reservations')
      .select('status,release_reason').eq('user_id', userId).eq('report_id', failedBody.reportId).single();
    expect(reservation).toMatchObject({ status: 'released', release_reason: 'grading_failed' });
    authState.userId = userId;
    const detail = await getReport(new Request(`http://localhost/api/reports/${failedBody.reportId}`), { params: Promise.resolve({ id: failedBody.reportId }) });
    expect(detail.status).toBe(200);
    expect((await detail.json()).report.status).toBe('failed');
  });

  it('幂等键重试只核销一次', async () => {
    await seedGrant(2);
    const idempotencyKey = `paid-idem-${crypto.randomUUID()}`;
    const payload = { ...gradingInput, idempotencyKey };
    const first = await postReport(post('/api/reports', payload));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const second = await postReport(post('/api/reports', payload));
    expect(second.status).toBe(200);
    expect((await second.json()).reportId).toBe(firstBody.reportId);
    const { count } = await admin.from('report_credit_reservations').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('request_id', `grading:${idempotencyKey}`);
    expect(count).toBe(1);
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(1);
  });

  it('报告 API：未核销 402，已核销 200，他人 404', async () => {
    const unbound = await seedUnboundReport(userId);
    const denied = await getReport(new Request(`http://localhost/api/reports/${unbound}`), { params: Promise.resolve({ id: unbound }) });
    expect(denied.status).toBe(402);

    await seedGrant(1, 'single_report');
    const created = await postReport(post('/api/reports', gradingInput));
    const createdBody = await created.json();
    const allowed = await getReport(new Request(`http://localhost/api/reports/${createdBody.reportId}`), { params: Promise.resolve({ id: createdBody.reportId }) });
    expect(allowed.status).toBe(200);
    const allowedBody = await allowed.json();
    expect(allowedBody.report.report.totalScore).toBe(15);
    expect(allowedBody.report.gradingInput).toMatchObject({ assessmentType: 'paper2', content: gradingInput.content });

    authState.userId = otherUserId;
    const foreign = await getReport(new Request(`http://localhost/api/reports/${createdBody.reportId}`), { params: Promise.resolve({ id: createdBody.reportId }) });
    expect(foreign.status).toBe(404);
    authState.userId = userId;
  });

  it('当前报告已授权时，API 也不携带 locked 旧稿的分数、正文或 history 项', async () => {
    await seedGrant(1, 'single_report');
    const marker = `LOCKED_PREVIOUS_${crypto.randomUUID()}`;
    const { data: essay } = await admin.from('essays').insert({
      user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '带锁定旧稿的作文',
    }).select().single();
    const { data: oldRevision } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: userId, revision_number: 1, input: { ...gradingInput, content: `${marker}${gradingInput.content}` },
    }).select().single();
    const { data: locked } = await admin.from('reports').insert({
      revision_id: oldRevision!.id, user_id: userId, status: 'complete', total_score: 29, max_score: 30,
      guide_version: 'language-literature-2021', report: { ...report, totalScore: 29, nextTime: marker },
    }).select().single();

    const created = await postReport(post('/api/reports', { ...gradingInput, essayId: essay!.id }));
    expect(created.status).toBe(200);
    const currentId = (await created.json()).reportId as string;
    const response = await getReport(new Request(`http://localhost/api/reports/${currentId}`), { params: Promise.resolve({ id: currentId }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.report.history.map((item: { id: string }) => item.id)).toEqual([currentId]);
    expect(body.report.comparison).toBeNull();
    expect(JSON.stringify(body)).not.toContain(marker);
    expect(JSON.stringify(body)).not.toContain(locked!.id);
    expect(JSON.stringify(body)).not.toContain('"totalScore":29');
  });

  it('无权益运行或重试批改任务返回 402', async () => {
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-run-${crypto.randomUUID()}`, input: gradingInput });
    const runDenied = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
    expect(runDenied.status).toBe(402);
    expect(grade).not.toHaveBeenCalled();

    const { error } = await admin.from('tasks').update({ status: 'failed', stage: 'failed' }).eq('id', task.id);
    expect(error).toBeNull();
    const retryDenied = await retryTaskRoute(post(`/api/tasks/${task.id}/retry`), { params: Promise.resolve({ id: task.id }) });
    expect(retryDenied.status).toBe(402);
  });

  it('有权益时任务 run 跑通并核销绑定报告', async () => {
    await seedGrant(1, 'single_report');
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-run-ok-${crypto.randomUUID()}`, input: gradingInput });
    let current = task;
    for (let guard = 0; guard < 5 && current.status !== 'complete'; guard += 1) {
      const response = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
      expect(response.status).toBe(200);
      current = (await response.json()).task;
    }
    expect(current.status).toBe('complete');
    const reportId = (current.result as { reportId?: string } | null)?.reportId;
    expect(reportId).toBeTruthy();
    const { data: reservation } = await admin.from('report_credit_reservations')
      .select('status,report_id').eq('user_id', userId).eq('report_id', reportId!).single();
    expect(reservation).toMatchObject({ status: 'committed' });
    const balance = await getReportCreditBalance(userId);
    expect(balance.remainingCredits).toBe(0);
  });

  it('失败返还后可直接重试，不重复扣次', async () => {
    await seedGrant(1, 'single_report');
    grade.mockRejectedValueOnce(new Error('评分引用核验失败'));
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-retry-${crypto.randomUUID()}`, input: gradingInput });
    let current = task;
    for (let guard = 0; guard < 5 && current.status !== 'failed'; guard += 1) {
      const response = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
      current = (await response.json()).task;
    }
    expect(current.status).toBe('failed');
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(1);

    const retryAllowed = await retryTaskRoute(post(`/api/tasks/${task.id}/retry`), { params: Promise.resolve({ id: task.id }) });
    expect(retryAllowed.status).toBe(200);
    let rerun = (await retryAllowed.json()).task;
    for (let guard = 0; guard < 5 && rerun.status !== 'complete'; guard += 1) {
      const response = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
      rerun = (await response.json()).task;
    }
    expect(rerun.status).toBe('complete');
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(0);
  });

  it('失败返还的次数被其他报告用后，重试旧任务 402', async () => {
    await seedGrant(1, 'single_report');
    grade.mockRejectedValueOnce(new Error('评分引用核验失败'));
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-retry-blocked-${crypto.randomUUID()}`, input: gradingInput });
    let current = task;
    for (let guard = 0; guard < 5 && current.status !== 'failed'; guard += 1) {
      const response = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
      current = (await response.json()).task;
    }
    expect(current.status).toBe('failed');
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(1);

    const created = await postReport(post('/api/reports', gradingInput));
    expect(created.status).toBe(200);
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(0);

    const retryDenied = await retryTaskRoute(post(`/api/tasks/${task.id}/retry`), { params: Promise.resolve({ id: task.id }) });
    expect(retryDenied.status).toBe(402);
  });

  it('跨用户运行或重试任务始终 404', async () => {
    await seedGrant(1, 'single_report');
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-foreign-${crypto.randomUUID()}`, input: gradingInput });
    authState.userId = otherUserId;
    const run = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
    expect(run.status).toBe(404);
    const retry = await retryTaskRoute(post(`/api/tasks/${task.id}/retry`), { params: Promise.resolve({ id: task.id }) });
    expect(retry.status).toBe(404);
    authState.userId = userId;
  });
});

describe.skipIf(!enabled)('付费报告权益闸门 · 终审修复', () => {
  beforeEach(async () => {
    userId = await createUser('owner');
    authState.userId = userId;
    grade.mockReset();
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id)));
  });

  it('failReport 清除报告内容列，失败报告 API 不返回 report_json', async () => {
    const reportId = await seedUnboundReport(userId, 'complete');
    const { failReport } = await import('@/lib/grading/persistence');
    await failReport(admin, reportId, '生成未通过完整性校验');
    const { data: row } = await admin.from('reports').select('status,report').eq('id', reportId).single();
    expect(row).toMatchObject({ status: 'failed', report: null });

    // 崩溃窗口遗留：status=failed 但 report 列仍有内容；绑定 released 预占后 API 也不得返回内容。
    const { data: essay } = await admin.from('essays').insert({ user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '遗留失败报告' }).select().single();
    const { data: revision } = await admin.from('essay_revisions').insert({ essay_id: essay!.id, user_id: userId, revision_number: 1, input: { content: '正文'.repeat(50) } }).select().single();
    const { data: legacy } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: userId, status: 'failed', guide_version: 'language-literature-2021',
      total_score: 19, max_score: 30, report: { responses: [], suggestions: [], nextTime: '不应泄露。' },
      error: '生成未通过完整性校验',
    }).select().single();
    await seedGrant(1, 'single_report');
    const reservation = await reserveAnyReportCredit(userId, `legacy-failed-${crypto.randomUUID()}`);
    const { attachReportToReservation, releaseReportCredit } = await import('@/lib/entitlements/service');
    await attachReportToReservation(reservation.reservationId, reservation.attemptToken, legacy!.id);
    await releaseReportCredit(reservation.reservationId, reservation.attemptToken, 'grading_failed');

    const response = await getReport(new Request(`http://localhost/api/reports/${legacy!.id}`), { params: Promise.resolve({ id: legacy!.id }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.report.status).toBe('failed');
    expect(body.report.report).toBeNull();
    expect(JSON.stringify(body)).not.toContain('不应泄露');
  });

  it('取消批改任务立即释放预占次数', async () => {
    await seedGrant(1, 'single_report');
    const task = await createTask({ userId, kind: 'grading', idempotencyKey: `paid-cancel-${crypto.randomUUID()}`, input: gradingInput });
    const runResponse = await runTaskRoute(post(`/api/tasks/${task.id}/run`), { params: Promise.resolve({ id: task.id }) });
    expect(runResponse.status).toBe(200);
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(0);
    const cancelResponse = await cancelTaskRoute(post(`/api/tasks/${task.id}/cancel`), { params: Promise.resolve({ id: task.id }) });
    expect(cancelResponse.status).toBe(200);
    expect((await getReportCreditBalance(userId)).remainingCredits).toBe(1);
    const { data: reservation } = await admin.from('report_credit_reservations')
      .select('status,release_reason').eq('user_id', userId).eq('request_id', `grading:${task.idempotencyKey}`).single();
    expect(reservation).toMatchObject({ status: 'released', release_reason: 'task_cancelled' });
  });
});
