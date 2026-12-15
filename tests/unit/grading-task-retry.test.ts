import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStore } from '@/lib/tasks/store';
import type { Task } from '@/lib/tasks/schema';
import { runNextTaskUnit } from '@/lib/tasks/runner';

const mocks = vi.hoisted(() => ({
  gradeEssay: vi.fn(),
  completeReport: vi.fn(),
  failReport: vi.fn(),
  createRevisionForGrading: vi.fn(),
  createPendingReport: vi.fn(),
}));

vi.mock('@/lib/grading/service', () => ({ gradeEssay: mocks.gradeEssay }));
vi.mock('@/lib/grading/persistence', () => ({
  completeReport: mocks.completeReport,
  failReport: mocks.failReport,
  createRevisionForGrading: mocks.createRevisionForGrading,
  createPendingReport: mocks.createPendingReport,
}));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({}) }));

function setup(initialAttemptCount = 0) {
  let task: Task = {
    id: 'grading-task', userId: 'user-1', kind: 'grading', status: 'pending', stage: 'report_pending',
    input: {
      course: 'language_literature', level: 'SL', assessmentType: 'paper1',
      responses: [{ sourceText: '这是一段足够长的被分析原文', guidingQuestion: '作者如何建构意义？', content: '这是一段足够长的作文正文，用来测试任务恢复行为。' }],
    },
    result: { revisionId: 'revision-1', reportId: 'report-1' }, idempotencyKey: 'key',
    completedUnits: 2, totalUnits: 3, attemptCount: initialAttemptCount,
    leaseExpiresAt: null, error: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  };
  let now = new Date('2026-12-01T00:00:00.000Z');
  const clone = () => structuredClone(task);
  const store: TaskStore = {
    insertTask: async () => { throw new Error('不应创建任务'); },
    getOwnedTask: async () => clone(),
    claimLease: async (claimed, leaseExpiresAt) => {
      task = { ...task, status: 'running', attemptCount: task.attemptCount + 1, leaseExpiresAt: leaseExpiresAt.toISOString() };
      return clone();
    },
    saveProgress: async (_id, _userId, progress) => {
      task = { ...task, ...progress, leaseExpiresAt: null };
      return clone();
    },
    markFailed: async (_id, _userId, error) => {
      task = { ...task, status: 'failed', error, leaseExpiresAt: null };
      return clone();
    },
    requeue: async (_id, _userId, { attemptCount, retryAt, stage }) => {
      task = { ...task, status: 'pending', attemptCount, stage, leaseExpiresAt: retryAt.toISOString(), error: null };
      return clone();
    },
    retry: async () => { throw new Error('不应手动重试'); },
    cancel: async () => { throw new Error('不应取消'); },
  };
  return {
    store,
    run: () => runNextTaskUnit(task.id, task.userId, { store, now: () => now }),
    advance30s: () => { now = new Date(now.getTime() + 30_000); },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.completeReport.mockResolvedValue(undefined);
  mocks.failReport.mockResolvedValue(undefined);
});

describe('真实评分任务的失败边界', () => {
  it('中间超时只重排，恢复后复用原 revision/report', async () => {
    const context = setup();
    mocks.gradeEssay
      .mockRejectedValueOnce(new DOMException('timeout after 70s', 'TimeoutError'))
      .mockResolvedValueOnce({ totalScore: 18, maxScore: 20 });

    await expect(context.run()).resolves.toMatchObject({ status: 'pending', stage: 'auto_retry', attemptCount: 1 });
    expect(mocks.failReport).not.toHaveBeenCalled();
    expect(mocks.createRevisionForGrading).not.toHaveBeenCalled();
    expect(mocks.createPendingReport).not.toHaveBeenCalled();

    context.advance30s();
    await expect(context.run()).resolves.toMatchObject({ status: 'complete', result: { reportId: 'report-1', totalScore: 18 } });
    expect(mocks.completeReport).toHaveBeenCalledWith(expect.anything(), 'report-1', expect.objectContaining({ totalScore: 18 }));
    expect(mocks.failReport).not.toHaveBeenCalled();
    expect(mocks.gradeEssay.mock.calls[1][2]).toEqual({ previousAttempts: 1 });
  });

  it('预算耗尽的最终超时才将报告标记失败', async () => {
    const context = setup(2);
    mocks.gradeEssay.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));

    await expect(context.run()).resolves.toMatchObject({ status: 'failed', attemptCount: 3 });
    expect(mocks.failReport).toHaveBeenCalledTimes(1);
    expect(mocks.failReport).toHaveBeenCalledWith(expect.anything(), 'report-1', expect.stringContaining('评分超时'));
  });
});
