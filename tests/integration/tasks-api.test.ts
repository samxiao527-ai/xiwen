import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingReport } from '@/lib/grading/schema';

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
// 跨作文分析单元改为确定性假实现：离线即可验证 102 单元长任务经 run API 持续推进、无 30 单元封顶。
vi.mock('@/lib/analysis/service', () => ({
  planAnalysisUnits: async () => ({ totalUnits: 102 }),
  runAnalysisUnit: async (task: { totalUnits: number | null }, unitIndex: number) => ({
    stage: `observed_${unitIndex + 1}_of_${Math.max((task.totalUnits ?? 0) - 2, 0)}`,
    result: {},
  }),
}));

import { POST as createTaskRoute } from '@/app/api/tasks/route';
import { GET as getTaskRoute } from '@/app/api/tasks/[id]/route';
import { POST as runTaskRoute } from '@/app/api/tasks/[id]/run/route';
import { POST as retryTaskRoute } from '@/app/api/tasks/[id]/retry/route';
import { POST as cancelTaskRoute } from '@/app/api/tasks/[id]/cancel/route';
import { createDbTaskStore } from '@/lib/tasks/store';
// 试点权限由本地测试授权记录提供，不经过任何支付权益。

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};

const gradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};

interface TaskBody {
  id: string;
  status: string;
  stage: string;
  completedUnits: number;
  error: string | null;
  result: Record<string, unknown> | null;
}

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const taskOf = async (response: Response): Promise<TaskBody> => (await response.json()).task;
const asOwner = (id: string) => ({ params: Promise.resolve({ id }) });

describe.skipIf(!enabled)('通用任务 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `tasks-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `tasks-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
    const { error: pilotError } = await admin.from('pilot_access_grants').insert({
      user_id: userId, institution_name: '集成测试机构', status: 'active', granted_by: 'tasks-api-test',
    });
    expect(pilotError).toBeNull();
  });

  beforeEach(() => {
    grade.mockReset();
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('相同幂等键的重复与并发提交只返回一个任务', async () => {
    const idempotencyKey = crypto.randomUUID();
    const body = { kind: 'grading', idempotencyKey, input: gradingInput };
    const first = await taskOf(await createTaskRoute(post('/api/tasks', body)));
    const [second, third] = await Promise.all([
      taskOf(await createTaskRoute(post('/api/tasks', body))),
      taskOf(await createTaskRoute(post('/api/tasks', body))),
    ]);
    expect(first.status).toBe('pending');
    expect(second.id).toBe(first.id);
    expect(third.id).toBe(first.id);
    const { count } = await admin.from('tasks').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('idempotency_key', idempotencyKey);
    expect(count).toBe(1);
  });

  it('客户端逐步驱动有界单元，刷新后从同一任务继续', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    expect(created).toMatchObject({ status: 'pending', completedUnits: 0, stage: 'queued' });

    let task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'running', completedUnits: 1, stage: 'revision_saved' });
    const essayId = task.result?.essayId as string;
    const revisionId = task.result?.revisionId as string;
    expect(essayId).toBeTruthy();
    expect(revisionId).toBeTruthy();
    const { data: revision } = await admin.from('essay_revisions').select('id').eq('id', revisionId).single();
    expect(revision).toBeTruthy();

    const refreshed = await taskOf(await getTaskRoute(new Request(`http://localhost/api/tasks/${created.id}`), asOwner(created.id)));
    expect(refreshed).toMatchObject({ status: 'running', completedUnits: 1, stage: 'revision_saved' });

    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'running', completedUnits: 2, stage: 'report_pending' });
    const reportId = task.result?.reportId as string;
    const { data: pendingReport } = await admin.from('reports').select('status').eq('id', reportId).single();
    expect(pendingReport).toMatchObject({ status: 'pending' });

    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'complete', completedUnits: 3, stage: 'complete' });
    expect(grade).toHaveBeenCalledOnce();
    const { data: completeReport } = await admin.from('reports').select('status,total_score,max_score').eq('id', reportId).single();
    expect(completeReport).toMatchObject({ status: 'complete', total_score: 15, max_score: 30 });
  });

  it('稿件已保存后评分失败，重试复用原任务且不新增稿件', async () => {
    grade.mockRejectedValueOnce(new Error('评分引用核验失败'));
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    let task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    const essayId = task.result?.essayId as string;
    const revisionId = task.result?.revisionId as string;
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    const reportId = task.result?.reportId as string;
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task.status).toBe('failed');
    expect(task.error).toContain('生成内容未通过完整性校验');

    const revisionCount = async () => (await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('essay_id', essayId)).count;
    expect(await revisionCount()).toBe(1);

    task = await taskOf(await retryTaskRoute(post(`/api/tasks/${created.id}/retry`), asOwner(created.id)));
    // 重试把 stage 重置为进行中状态：不再沿用失败前的旧 stage 文案。
    expect(task).toMatchObject({ status: 'pending', completedUnits: 2, stage: 'queued' });
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'complete', completedUnits: 3, stage: 'complete' });
    expect(grade).toHaveBeenCalledTimes(2);
    expect(await revisionCount()).toBe(1);
    const { data: reportRows } = await admin.from('reports').select('id,status').eq('revision_id', revisionId);
    expect(reportRows).toHaveLength(1);
    expect(reportRows?.[0]).toMatchObject({ id: reportId, status: 'complete' });
  });

  it('跨作文分析 102 单元任务可经 run 接口持续推进，超过 30 单元不封顶', async () => {
    const created = await taskOf(await createTaskRoute(post('/api/tasks', {
      kind: 'cross_essay_analysis',
      idempotencyKey: crypto.randomUUID(),
      input: { days: 30 },
    })));
    expect(created).toMatchObject({ status: 'pending', completedUnits: 0, totalUnits: 102 });
    for (let unit = 1; unit <= 32; unit += 1) {
      const task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
      expect(task).toMatchObject({ status: 'running', completedUnits: unit, totalUnits: 102 });
    }
  });

  it('取消只阻止未执行单元', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    let task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task.completedUnits).toBe(1);
    task = await taskOf(await cancelTaskRoute(post(`/api/tasks/${created.id}/cancel`), asOwner(created.id)));
    expect(task.status).toBe('cancelled');
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'cancelled', completedUnits: 1 });
    expect(grade).not.toHaveBeenCalled();
  });

  it('未失败的任务不能重试，已结束的任务不能取消', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    const retryResponse = await retryTaskRoute(post(`/api/tasks/${created.id}/retry`), asOwner(created.id));
    expect(retryResponse.status).toBe(409);

    let task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task.status).toBe('complete');
    const cancelResponse = await cancelTaskRoute(post(`/api/tasks/${created.id}/cancel`), asOwner(created.id));
    expect(cancelResponse.status).toBe(409);
  });

  it('未过期租约不可被抢占：在途执行期间他人运行返回 409 且不会重复写稿', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    const store = createDbTaskStore(admin);
    const view = await store.getOwnedTask(created.id, userId);
    const claimed = await store.claimLease(view, new Date(Date.now() + 120_000), new Date());
    if (!claimed) throw new Error('首个执行者应能抢到租约');

    const revisionsBefore = (await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;
    const response = await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id));
    expect(response.status).toBe(409);

    const after = await store.getOwnedTask(created.id, userId);
    expect(after).toMatchObject({ status: 'running', completedUnits: 0 });
    expect(after.leaseExpiresAt).toBe(claimed.leaseExpiresAt);
    const revisionsAfter = (await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;
    expect(revisionsAfter).toBe(revisionsBefore);
    expect(grade).not.toHaveBeenCalled();
  });

  it('过期租约可被回收，任务从断点继续执行且不重复写稿', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    let task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'running', completedUnits: 1, stage: 'revision_saved' });
    const essayId = task.result?.essayId as string;

    const { error } = await admin.from('tasks')
      .update({ lease_expires_at: new Date(Date.now() - 1_000).toISOString(), status: 'running' })
      .eq('id', created.id);
    expect(error).toBeNull();

    task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task).toMatchObject({ status: 'running', completedUnits: 2, stage: 'report_pending' });
    const { count } = await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('essay_id', essayId);
    expect(count).toBe(1);
  });

  it('在途单元执行期间取消，最终状态保持 cancelled 且不被在途写回覆盖', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    const task = await taskOf(await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id)));
    expect(task.completedUnits).toBe(2);
    const revisionId = task.result?.revisionId as string;

    let signalGradeStarted!: () => void;
    const gradeStarted = new Promise<void>((resolve) => { signalGradeStarted = resolve; });
    let releaseGrade!: (value: GradingReport) => void;
    const gradeGate = new Promise<GradingReport>((resolve) => { releaseGrade = resolve; });
    grade.mockImplementation(async () => {
      signalGradeStarted();
      return gradeGate;
    });

    const inFlight = runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id));
    await gradeStarted;
    const cancelled = await taskOf(await cancelTaskRoute(post(`/api/tasks/${created.id}/cancel`), asOwner(created.id)));
    expect(cancelled).toMatchObject({ status: 'cancelled', completedUnits: 2 });

    releaseGrade(report);
    const finished = await taskOf(await inFlight);
    expect(finished).toMatchObject({ status: 'cancelled', completedUnits: 2, stage: 'report_pending' });

    const current = await taskOf(await getTaskRoute(new Request(`http://localhost/api/tasks/${created.id}`), asOwner(created.id)));
    expect(current.status).toBe('cancelled');
    const { data: reportRows } = await admin.from('reports').select('id,status').eq('revision_id', revisionId);
    expect(reportRows).toHaveLength(1);
    const retryResponse = await retryTaskRoute(post(`/api/tasks/${created.id}/retry`), asOwner(created.id));
    expect(retryResponse.status).toBe(409);
    expect(grade).toHaveBeenCalledTimes(1);
  });

  it('他人任务不可见也不可执行', async () => {
    const idempotencyKey = crypto.randomUUID();
    const created = await taskOf(await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey, input: gradingInput })));
    authState.userId = otherUserId;
    const getResponse = await getTaskRoute(new Request(`http://localhost/api/tasks/${created.id}`), asOwner(created.id));
    expect(getResponse.status).toBe(404);
    const runResponse = await runTaskRoute(post(`/api/tasks/${created.id}/run`), asOwner(created.id));
    expect(runResponse.status).toBe(404);
    const cancelResponse = await cancelTaskRoute(post(`/api/tasks/${created.id}/cancel`), asOwner(created.id));
    expect(cancelResponse.status).toBe(404);
    authState.userId = userId;
  });

  it('未登录请求被拒绝', async () => {
    authState.userId = '';
    const response = await createTaskRoute(post('/api/tasks', { kind: 'grading', idempotencyKey: crypto.randomUUID(), input: gradingInput }));
    expect(response.status).toBe(401);
    authState.userId = userId;
  });
});
