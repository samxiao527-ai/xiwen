import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/lib/tasks/schema';
import { TaskConflictError } from '@/lib/tasks/store';
import { PilotReportAccessError } from '@/lib/access/pilot';
import { runTaskCronBatch } from '@/lib/tasks/cron';

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1', userId: 'user-1', kind: 'grading', status: 'running', stage: 'queued',
    input: {}, result: null, idempotencyKey: 'key-1', completedUnits: 0, totalUnits: 3,
    attemptCount: 0, leaseExpiresAt: null, error: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function cursor(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1', userId: 'user-1', kind: 'grading' as const, idempotencyKey: 'key-1',
    completedUnits: 0, updatedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  };
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    listTasks: vi.fn().mockResolvedValue([]),
    requireAccess: vi.fn().mockResolvedValue(undefined),
    runNextUnit: vi.fn(),
    ...overrides,
  };
}

describe('cron 任务批处理', () => {
  it('grading 每个单元执行前都检查试点权限，并在一次调用内完成三个单元', async () => {
    const states = [
      task({ completedUnits: 1, stage: 'revision_saved' }),
      task({ completedUnits: 2, stage: 'report_pending' }),
      task({ completedUnits: 3, stage: 'complete', status: 'complete' }),
    ];
    const dependencies = deps({
      listTasks: vi.fn().mockResolvedValue([cursor()]),
      runNextUnit: vi.fn().mockImplementation(async () => states.shift()!),
    });
    await expect(runTaskCronBatch(dependencies)).resolves.toEqual({ tasks: 1, units: 3 });
    expect(dependencies.runNextUnit).toHaveBeenCalledTimes(3);
    expect(dependencies.requireAccess).toHaveBeenCalledTimes(3);
    for (let index = 0; index < 3; index += 1) {
      expect(dependencies.requireAccess.mock.invocationCallOrder[index]).toBeLessThan(dependencies.runNextUnit.mock.invocationCallOrder[index]);
    }
  });

  it('跨作文分析不使用详细报告权限闸门，单任务每轮最多三个单元', async () => {
    let completedUnits = 0;
    const dependencies = deps({
      listTasks: vi.fn().mockResolvedValue([cursor({ id: 'analysis-1', kind: 'cross_essay_analysis' })]),
      runNextUnit: vi.fn().mockImplementation(async () => task({
        id: 'analysis-1', kind: 'cross_essay_analysis', totalUnits: 10,
        completedUnits: ++completedUnits, status: 'running',
      })),
    });
    await expect(runTaskCronBatch(dependencies)).resolves.toEqual({ tasks: 1, units: 3 });
    expect(dependencies.runNextUnit).toHaveBeenCalledTimes(3);
    expect(dependencies.requireAccess).not.toHaveBeenCalled();
  });

  it('撤销试点权限后不推进 grading，也不阻断其他候选任务', async () => {
    const dependencies = deps({
      listTasks: vi.fn().mockResolvedValue([
        cursor(),
        cursor({ id: 'analysis-1', kind: 'cross_essay_analysis' }),
      ]),
      requireAccess: vi.fn().mockRejectedValue(new PilotReportAccessError()),
      runNextUnit: vi.fn()
        .mockResolvedValueOnce(task({ id: 'analysis-1', kind: 'cross_essay_analysis', completedUnits: 1 }))
        .mockResolvedValueOnce(task({ id: 'analysis-1', kind: 'cross_essay_analysis', completedUnits: 2, status: 'complete' })),
    });
    await expect(runTaskCronBatch(dependencies)).resolves.toEqual({ tasks: 1, units: 2 });
    expect(dependencies.runNextUnit.mock.calls).toEqual([
      ['analysis-1', 'user-1'],
      ['analysis-1', 'user-1'],
    ]);
  });

  it('租约冲突跳过当前任务', async () => {
    const dependencies = deps({
      listTasks: vi.fn().mockResolvedValue([cursor({ kind: 'cross_essay_analysis' })]),
      runNextUnit: vi.fn().mockRejectedValue(new TaskConflictError()),
    });
    await expect(runTaskCronBatch(dependencies)).resolves.toEqual({ tasks: 0, units: 0 });
  });

  it('权限底层故障与未知错误记录并抛出，避免静默放行', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('pilot storage unavailable');
    const dependencies = deps({
      listTasks: vi.fn().mockResolvedValue([cursor()]),
      requireAccess: vi.fn().mockRejectedValue(failure),
    });
    await expect(runTaskCronBatch(dependencies)).rejects.toBe(failure);
    expect(dependencies.runNextUnit).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
