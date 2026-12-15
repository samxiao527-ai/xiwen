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

import { createTask, retryTask, runNextTaskUnit } from '@/lib/tasks/runner';
import { createDbTaskStore, type TaskStore } from '@/lib/tasks/store';
import { createPendingReport, createRevisionForGrading } from '@/lib/grading/persistence';

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};

let admin: SupabaseClient;
let userId: string;

const inputFor = (works: [string, string], question: string) => ({
  course: 'language_literature' as const, level: 'SL' as const, assessmentType: 'paper2' as const,
  question, works, content: '比较分析正文'.repeat(20),
});

// saveProgress 崩溃：稿件/报告行已提交，tasks 进度更新丢失。
function crashAfterUnitStore(base: TaskStore): TaskStore {
  return {
    ...base,
    saveProgress: () => Promise.reject(new Error('crash: tasks progress update lost')),
  };
}

describe.skipIf(!enabled)('批改任务崩溃重放（真实 Supabase）', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const created = await admin.auth.admin.createUser({ email: `grading-crash-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    authState.userId = userId;
  });

  beforeEach(() => {
    grade.mockReset();
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it('单元 0：revision 已写入但 saveProgress 失败，重跑读回原 essay/revision，不新建作文', async () => {
    const works: [string, string] = ['崩溃甲', '崩溃乙'];
    const question = `单元零崩溃-${crypto.randomUUID().slice(0, 8)}`;
    const task = await createTask({
      userId, kind: 'grading', idempotencyKey: crypto.randomUUID(), input: inputFor(works, question),
    });

    // 崩溃窗口：essay+revision 已落库（携带 source_task_id），任务进度未保存。
    const crashed = await runNextTaskUnit(task.id, userId, { store: crashAfterUnitStore(createDbTaskStore(admin)) });
    expect(crashed.status).toBe('failed');
    const { data: revisions, error: revisionError } = await admin.from('essay_revisions')
      .select('id,essay_id,revision_number,source_task_id').eq('source_task_id', task.id);
    expect(revisionError).toBeNull();
    expect(revisions).toHaveLength(1);
    const revision = revisions![0];
    expect(revision.revision_number).toBe(1);
    const essayId = revision.essay_id as string;
    const revisionId = revision.id as string;

    // 客户端按原任务重试：单元 0 先读回已有 revision，不得再建 essay。
    await retryTask(task.id, userId);
    const rerun = await runNextTaskUnit(task.id, userId, { store: createDbTaskStore(admin) });
    expect(rerun).toMatchObject({ status: 'running', completedUnits: 1, stage: 'revision_saved' });
    expect(rerun.result).toMatchObject({ essayId, revisionId });

    const { count: revisionCount } = await admin.from('essay_revisions')
      .select('id', { count: 'exact', head: true }).eq('source_task_id', task.id);
    expect(revisionCount).toBe(1);
    const title = `${works.join(' × ')}：${question}`;
    const { count: essayCount } = await admin.from('essays')
      .select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('title', title);
    expect(essayCount).toBe(1);

    // 后续单元正常完成，评分只发生一次。
    const pendingStep = await runNextTaskUnit(task.id, userId);
    expect(pendingStep).toMatchObject({ status: 'running', completedUnits: 2, stage: 'report_pending' });
    const done = await runNextTaskUnit(task.id, userId);
    expect(done).toMatchObject({ status: 'complete', completedUnits: 3, stage: 'complete' });
    expect(grade).toHaveBeenCalledOnce();
  });

  it('单元 1：pending 报告已写入但 saveProgress 失败，重跑读回原报告，不重复建报告', async () => {
    const works: [string, string] = ['崩溃丙', '崩溃丁'];
    const question = `单元一崩溃-${crypto.randomUUID().slice(0, 8)}`;
    const task = await createTask({
      userId, kind: 'grading', idempotencyKey: crypto.randomUUID(), input: inputFor(works, question),
    });

    const first = await runNextTaskUnit(task.id, userId);
    expect(first).toMatchObject({ completedUnits: 1, stage: 'revision_saved' });
    const revisionId = first.result?.revisionId as string;

    // 崩溃窗口：pending 报告已落库（携带 source_task_id），任务进度未保存。
    const crashed = await runNextTaskUnit(task.id, userId, { store: crashAfterUnitStore(createDbTaskStore(admin)) });
    expect(crashed.status).toBe('failed');
    const { data: reports, error: reportError } = await admin.from('reports')
      .select('id,status,source_task_id').eq('source_task_id', task.id);
    expect(reportError).toBeNull();
    expect(reports).toHaveLength(1);
    expect(reports?.[0]).toMatchObject({ status: 'pending' });
    const reportId = reports![0].id as string;

    // 重试：单元 1 先读回已有报告，不得创建第二份 pending 报告。
    await retryTask(task.id, userId);
    const rerun = await runNextTaskUnit(task.id, userId, { store: createDbTaskStore(admin) });
    expect(rerun).toMatchObject({ status: 'running', completedUnits: 2, stage: 'report_pending' });
    expect(rerun.result?.reportId).toBe(reportId);
    const { count: reportCount } = await admin.from('reports')
      .select('id', { count: 'exact', head: true }).eq('revision_id', revisionId);
    expect(reportCount).toBe(1);

    const done = await runNextTaskUnit(task.id, userId);
    expect(done).toMatchObject({ status: 'complete', completedUnits: 3 });
    expect(grade).toHaveBeenCalledOnce();
    const { data: complete } = await admin.from('reports').select('status').eq('id', reportId).single();
    expect(complete).toMatchObject({ status: 'complete' });
  });

  it('过期租约回收后重放单元 0，同样读回已存稿件而非新建', async () => {
    const works: [string, string] = ['崩溃戊', '崩溃己'];
    const question = `租约崩溃-${crypto.randomUUID().slice(0, 8)}`;
    const task = await createTask({
      userId, kind: 'grading', idempotencyKey: crypto.randomUUID(), input: inputFor(works, question),
    });
    const store = createDbTaskStore(admin);
    const view = await store.getOwnedTask(task.id, userId);
    const claimed = await store.claimLease(view, new Date(Date.now() + 120_000), new Date());
    if (!claimed) throw new Error('首个执行者应能抢到租约');
    // 模拟进程在单元 0 落库后、saveProgress 前死亡：租约过期，进度停在 0。
    await store.claimLease(claimed, new Date(Date.now() - 1_000), new Date());
    const { createRevisionForGrading: createRevision } = await import('@/lib/grading/persistence');
    const saved = await createRevision(admin, inputFor(works, question), userId, { sourceTaskId: task.id });
    const { error: leaseError } = await admin.from('tasks')
      .update({ lease_expires_at: new Date(Date.now() - 1_000).toISOString(), status: 'running' })
      .eq('id', task.id);
    expect(leaseError).toBeNull();

    const rerun = await runNextTaskUnit(task.id, userId, { store });
    expect(rerun).toMatchObject({ completedUnits: 1, stage: 'revision_saved' });
    expect(rerun.result).toMatchObject({ essayId: saved.essayId, revisionId: saved.revisionId });
    const { count } = await admin.from('essay_revisions')
      .select('id', { count: 'exact', head: true }).eq('source_task_id', task.id);
    expect(count).toBe(1);
    const title = `${works.join(' × ')}：${question}`;
    const { count: essayCount } = await admin.from('essays')
      .select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('title', title);
    expect(essayCount).toBe(1);
  });

  it('唯一兜底：同任务直插第二行被数据库拒绝；旧无任务路径 source_task_id 为空', async () => {
    const works: [string, string] = ['兜底甲', '兜底乙'];
    const question = `唯一兜底-${crypto.randomUUID().slice(0, 8)}`;
    const task = await createTask({
      userId, kind: 'grading', idempotencyKey: crypto.randomUUID(), input: inputFor(works, question),
    });
    const { createRevisionForGrading: createRevision } = await import('@/lib/grading/persistence');
    const first = await createRevision(admin, inputFor(works, question), userId, { sourceTaskId: task.id });
    const duplicate = await admin.from('essay_revisions').insert({
      essay_id: first.essayId, user_id: userId, revision_number: 2,
      input: inputFor(works, question), source_task_id: task.id,
    });
    expect(duplicate.error?.code).toBe('23505');

    // 旧路径（报告路由直接调用，无任务 id）不带 source_task_id，行为不变。
    const legacy = await createRevisionForGrading(admin, inputFor(['旧路甲', '旧路乙'], `旧路径-${crypto.randomUUID().slice(0, 8)}`), userId);
    const { data: legacyRevision } = await admin.from('essay_revisions')
      .select('source_task_id').eq('id', legacy.revisionId).single();
    expect(legacyRevision?.source_task_id).toBeNull();
    const legacyPending = await createPendingReport(admin, { revisionId: legacy.revisionId, userId });
    const { data: legacyReport } = await admin.from('reports')
      .select('source_task_id').eq('id', legacyPending.reportId).single();
    expect(legacyReport?.source_task_id).toBeNull();
  });
});
