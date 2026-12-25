import { describe, expect, it, vi } from 'vitest';
import {
  cancelTask,
  createTask,
  retryTask,
  runNextTaskUnit,
  type TaskHandler,
  type TaskRunnerDependencies,
} from '@/lib/tasks/runner';
import {
  InvalidTaskTransitionError,
  TaskConflictError,
  TaskNotFoundError,
  type TaskStore,
} from '@/lib/tasks/store';
import type { Task, TaskKind } from '@/lib/tasks/schema';

function createFakeStore() {
  const rows = new Map<string, Task>();
  let nextId = 1;
  const clone = (task: Task): Task => structuredClone(task);
  const store: TaskStore = {
    async insertTask({ userId, kind, idempotencyKey, input, totalUnits }) {
      const existing = [...rows.values()].find(
        (row) => row.userId === userId && row.idempotencyKey === idempotencyKey,
      );
      if (existing) return clone(existing);
      const now = new Date(0).toISOString();
      const row: Task = {
        id: `task-${nextId}`,
        userId,
        kind,
        status: 'pending',
        stage: 'queued',
        input,
        result: null,
        idempotencyKey,
        completedUnits: 0,
        totalUnits,
        attemptCount: 0,
        leaseExpiresAt: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      };
      nextId += 1;
      rows.set(row.id, row);
      return clone(row);
    },
    async getOwnedTask(taskId, userId) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      return clone(row);
    },
    async claimLease(task, leaseExpiresAt, now, { countAttempt } = { countAttempt: true }) {
      const row = rows.get(task.id);
      if (!row) throw new TaskNotFoundError();
      if (row.status !== 'pending' && row.status !== 'running') return null;
      if (row.leaseExpiresAt !== null && row.leaseExpiresAt > now.toISOString()) return null;
      row.status = 'running';
      row.leaseExpiresAt = leaseExpiresAt.toISOString();
      if (countAttempt) row.attemptCount += 1;
      row.updatedAt = now.toISOString();
      return clone(row);
    },
    async saveProgress(taskId, userId, progress, now) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      row.completedUnits = progress.completedUnits;
      row.stage = progress.stage;
      row.result = progress.result;
      row.status = progress.status;
      row.leaseExpiresAt = null;
      row.updatedAt = now.toISOString();
      return clone(row);
    },
    async markFailed(taskId, userId, error, now) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      row.status = 'failed';
      row.error = error;
      row.leaseExpiresAt = null;
      row.updatedAt = now.toISOString();
      return clone(row);
    },
    async requeue(taskId, userId, { attemptCount, retryAt, stage, result }, now) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      row.status = 'pending';
      row.stage = stage;
      row.attemptCount = attemptCount;
      row.result = result;
      row.leaseExpiresAt = retryAt.toISOString();
      row.error = null;
      row.updatedAt = now.toISOString();
      return clone(row);
    },
    async retry(taskId, userId) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      if (row.status !== 'failed') throw new InvalidTaskTransitionError('只有失败的任务可以重试');
      row.status = 'pending';
      // 与 store.ts 一致：重试把 stage 重置为进行中状态，不沿用失败前旧 stage。
      row.stage = 'queued';
      row.error = null;
      row.attemptCount = 0;
      row.result = { ...(row.result ?? {}), _retryCount: 0 };
      row.leaseExpiresAt = null;
      return clone(row);
    },
    async cancel(taskId, userId) {
      const row = rows.get(taskId);
      if (!row || row.userId !== userId) throw new TaskNotFoundError();
      if (row.status !== 'pending' && row.status !== 'running') {
        throw new InvalidTaskTransitionError('任务已结束，无法取消');
      }
      row.status = 'cancelled';
      row.leaseExpiresAt = null;
      return clone(row);
    },
  };
  return { store, rows };
}

function createFakeHandler(totalUnits = 3) {
  return {
    totalUnits: () => totalUnits,
    isModelUnit: (unitIndex: number) => Number.isInteger(unitIndex),
    executeUnit: vi.fn(async (_task: Task, unitIndex: number) => ({
      stage: `stage-${unitIndex}`,
      result: { [`unit${unitIndex}`]: unitIndex },
    })),
  };
}

function deps(store: TaskStore, handler: TaskHandler): TaskRunnerDependencies {
  return {
    store,
    handlers: { grading: handler },
    leaseMs: 60_000,
    now: () => new Date('2026-11-16T00:00:00.000Z'),
  };
}

const gradingArgs = {
  userId: 'user-1',
  kind: 'grading' as const,
  idempotencyKey: 'key-1',
  input: { some: 'input' },
};

describe('通用任务执行器', () => {
  it('每次运行只完成一个有界单元，全部完成后再次运行是空操作', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    const created = await createTask(gradingArgs, deps(store, handler));
    expect(created).toMatchObject({ status: 'pending', stage: 'queued', completedUnits: 0, totalUnits: 3 });

    let task = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(task).toMatchObject({ status: 'running', stage: 'stage-0', completedUnits: 1 });
    expect(task.result).toMatchObject({ unit0: 0 });
    task = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(task).toMatchObject({ status: 'running', stage: 'stage-1', completedUnits: 2 });
    expect(task.result).toMatchObject({ unit0: 0, unit1: 1 });
    task = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(task).toMatchObject({ status: 'complete', stage: 'stage-2', completedUnits: 3 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(3);

    const again = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(again).toMatchObject({ status: 'complete', completedUnits: 3 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(3);
  });

  it('相同幂等键只创建一个任务', async () => {
    const { store, rows } = createFakeStore();
    const handler = createFakeHandler();
    const first = await createTask(gradingArgs, deps(store, handler));
    const second = await createTask({ ...gradingArgs, input: { other: true } }, deps(store, handler));
    expect(second.id).toBe(first.id);
    expect(rows.size).toBe(1);
  });

  it('取消只阻止未执行单元', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    const created = await createTask(gradingArgs, deps(store, handler));
    await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    const cancelled = await cancelTask(created.id, 'user-1', deps(store, handler));
    expect(cancelled).toMatchObject({ status: 'cancelled', completedUnits: 1 });
    const after = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(after).toMatchObject({ status: 'cancelled', completedUnits: 1 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(1);
  });

  it('已结束任务不能取消或重试', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler(1);
    const created = await createTask(gradingArgs, deps(store, handler));
    await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    await expect(cancelTask(created.id, 'user-1', deps(store, handler))).rejects.toThrow(InvalidTaskTransitionError);
    await expect(retryTask(created.id, 'user-1', deps(store, handler))).rejects.toThrow(InvalidTaskTransitionError);
  });

  it('失败保留进度，重试从断点继续且不重跑已完成单元', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    handler.executeUnit
      .mockImplementationOnce(async () => ({ stage: 'stage-0', result: { unit0: 0 } }))
      .mockRejectedValueOnce(new Error('评分引用核验失败'))
      .mockImplementation(async (_task: Task, unitIndex: number) => ({
        stage: `stage-${unitIndex}`,
        result: { [`unit${unitIndex}`]: unitIndex },
      }));
    const created = await createTask(gradingArgs, deps(store, handler));
    await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    const failed = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(failed).toMatchObject({ status: 'failed', completedUnits: 1, stage: 'stage-0' });
    expect(failed.error).toContain('完整性校验');
    expect(failed.error).not.toContain('评分引用核验失败');
    expect(failed.result).toMatchObject({ unit0: 0 });

    const retried = await retryTask(created.id, 'user-1', deps(store, handler));
    expect(retried).toMatchObject({ status: 'pending', completedUnits: 1, attemptCount: 0, stage: 'queued', result: { _retryCount: 0 } });
    const resumed = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(resumed).toMatchObject({ status: 'running', completedUnits: 2, stage: 'stage-1' });
    expect(handler.executeUnit.mock.calls.map((call) => call[1])).toEqual([0, 1, 1]);
  });

  it('重试把 stage 重置为进行中状态，不沿用失败前的旧 stage 文案', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    handler.executeUnit
      .mockImplementationOnce(async () => ({ stage: 'stage-0', result: { unit0: 0 } }))
      .mockRejectedValueOnce(new Error('评分引用核验失败'));
    const created = await createTask(gradingArgs, deps(store, handler));
    await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    const failed = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
    expect(failed).toMatchObject({ status: 'failed', stage: 'stage-0' });

    const retried = await retryTask(created.id, 'user-1', deps(store, handler));
    expect(retried).toMatchObject({ status: 'pending', stage: 'queued', completedUnits: 1 });
  });

  it('长任务超过 30 个单元仍可持续推进，无 30 单元封顶', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler(102);
    const created = await createTask(gradingArgs, deps(store, handler));
    for (let unit = 1; unit <= 35; unit += 1) {
      const task = await runNextTaskUnit(created.id, 'user-1', deps(store, handler));
      expect(task).toMatchObject({ status: 'running', completedUnits: unit, totalUnits: 102 });
    }
  });

  it('评分超时置回 pending，30 秒退避后从原单元自动恢复', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    handler.isModelUnit = (unitIndex) => unitIndex === 2;
    handler.executeUnit
      .mockImplementationOnce(async () => ({ stage: 'stage-0', result: { unit0: 0 } }))
      .mockImplementationOnce(async () => ({ stage: 'stage-1', result: { unit1: 1 } }))
      .mockRejectedValueOnce(new DOMException('slow response exceeded 70s', 'TimeoutError'))
      .mockImplementation(async (_task: Task, unitIndex: number) => ({
        stage: `stage-${unitIndex}`,
        result: { [`unit${unitIndex}`]: unitIndex },
      }));
    let nowMs = Date.parse('2026-11-16T00:00:00.000Z');
    const timedDeps = { ...deps(store, handler), now: () => new Date(nowMs) };
    const created = await createTask(gradingArgs, timedDeps);
    await runNextTaskUnit(created.id, 'user-1', timedDeps);
    await runNextTaskUnit(created.id, 'user-1', timedDeps);

    const waiting = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(waiting).toMatchObject({
      status: 'pending', stage: 'auto_retry', completedUnits: 2, attemptCount: 1,
      leaseExpiresAt: '2026-11-16T00:00:30.000Z', error: null,
    });
    const early = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(early).toEqual(waiting);
    expect(handler.executeUnit).toHaveBeenCalledTimes(3);

    nowMs += 30_000;
    const resumed = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(resumed).toMatchObject({ status: 'complete', stage: 'stage-2', completedUnits: 3, attemptCount: 2 });
    expect(handler.executeUnit.mock.calls.map((call) => call[1])).toEqual([0, 1, 2, 2]);
  });

  it('连续超时按 30 秒、90 秒退避，第三次失败才进入终态', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler(1);
    handler.executeUnit.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
    let nowMs = Date.parse('2026-11-16T00:00:00.000Z');
    const timedDeps = { ...deps(store, handler), now: () => new Date(nowMs) };
    const created = await createTask(gradingArgs, timedDeps);

    const first = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(first).toMatchObject({ status: 'pending', attemptCount: 1, leaseExpiresAt: '2026-11-16T00:00:30.000Z' });
    nowMs += 30_000;
    const second = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(second).toMatchObject({ status: 'pending', attemptCount: 2, leaseExpiresAt: '2026-11-16T00:02:00.000Z' });
    nowMs += 90_000;
    const third = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(third).toMatchObject({ status: 'failed', attemptCount: 3 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(3);
  });

  it('主备一次消耗两次预算时，任务只再允许一次执行', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler(1);
    handler.executeUnit.mockRejectedValue(Object.assign(new Error('primary and fallback timeout'), {
      name: 'TimeoutError', attemptsUsed: 2, retryable: true,
    }));
    let nowMs = Date.parse('2026-11-16T00:00:00.000Z');
    const timedDeps = { ...deps(store, handler), now: () => new Date(nowMs) };
    const created = await createTask(gradingArgs, timedDeps);

    const first = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(first).toMatchObject({ status: 'pending', attemptCount: 2 });
    nowMs += 30_000;
    const second = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(second).toMatchObject({ status: 'failed', attemptCount: 3 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(2);
  });

  it('非模型单元连续超时也最多重试两次，第三次进入终态', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler(1);
    handler.isModelUnit = () => false;
    handler.executeUnit.mockRejectedValue(new DOMException('database statement timeout', 'TimeoutError'));
    let nowMs = Date.parse('2026-11-16T00:00:00.000Z');
    const timedDeps = { ...deps(store, handler), now: () => new Date(nowMs) };
    const created = await createTask(gradingArgs, timedDeps);

    const first = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(first).toMatchObject({ status: 'pending', attemptCount: 0, leaseExpiresAt: '2026-11-16T00:00:30.000Z' });
    nowMs += 30_000;
    const second = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(second).toMatchObject({ status: 'pending', attemptCount: 0, leaseExpiresAt: '2026-11-16T00:02:00.000Z' });
    nowMs += 90_000;
    const third = await runNextTaskUnit(created.id, 'user-1', timedDeps);
    expect(third).toMatchObject({ status: 'failed', attemptCount: 0 });
    expect(handler.executeUnit).toHaveBeenCalledTimes(3);
  });

  it('租约被占用时返回冲突而不是重复执行', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    const created = await createTask(gradingArgs, deps(store, handler));
    const lockedStore: TaskStore = { ...store, claimLease: async () => null };
    await expect(runNextTaskUnit(created.id, 'user-1', deps(lockedStore, handler))).rejects.toThrow(TaskConflictError);
    expect(handler.executeUnit).not.toHaveBeenCalled();
  });

  it('非任务所有者拿不到任务', async () => {
    const { store } = createFakeStore();
    const handler = createFakeHandler();
    const created = await createTask(gradingArgs, deps(store, handler));
    await expect(runNextTaskUnit(created.id, 'user-2', deps(store, handler))).rejects.toThrow(TaskNotFoundError);
    await expect(cancelTask(created.id, 'user-2', deps(store, handler))).rejects.toThrow(TaskNotFoundError);
  });

  it('不支持的任务类型执行时按失败保护处理', async () => {
    const { store } = createFakeStore();
    const created = await createTask(
      { userId: 'user-1', kind: 'bogus' as TaskKind, idempotencyKey: 'key-x', input: {} },
      { store, now: () => new Date('2026-11-16T00:00:00.000Z') },
    );
    const failed = await runNextTaskUnit(created.id, 'user-1', { store, now: () => new Date('2026-11-16T00:00:00.000Z') });
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('不支持的任务类型');
  });
});
