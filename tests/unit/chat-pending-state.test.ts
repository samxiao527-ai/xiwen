import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PendingMessage } from '@/components/chat/message-list';
import { reduceChatStages, type ChatPendingStage } from '@/components/chat/pending-stages';
import {
  isResumedSnapshot,
  needsNextBurst,
  taskSnapshotChanged,
  TaskStatus,
  MAX_RUNS_PER_SESSION,
  type TaskStatusData,
} from '@/components/chat/task-status';

describe('真实答疑等待阶段', () => {
  it('只更新实际收到的阶段，不按时间推进', () => {
    expect(reduceChatStages([], { stage: 'retrieving', state: 'started' })).toEqual([
      { stage: 'retrieving', state: 'started' },
    ]);
    expect(reduceChatStages(
      [{ stage: 'retrieving', state: 'started' }],
      { stage: 'retrieving', state: 'completed' },
    )).toEqual([{ stage: 'retrieving', state: 'completed' }]);
  });

  it('没有事件时显示中性等待，实际阶段到达后显示真实状态', () => {
    const waiting = renderToStaticMarkup(createElement(PendingMessage, { stages: [] }));
    expect(waiting).toContain('正在等待回复');
    expect(waiting).not.toContain('查看分析过程');
    expect(waiting).not.toContain('深读文本');

    const stages: ChatPendingStage[] = [
      { stage: 'understanding', state: 'completed' },
      { stage: 'retrieving', state: 'started' },
    ];
    const html = renderToStaticMarkup(createElement(PendingMessage, { stages }));
    expect(html).toContain('已理解问题');
    expect(html).toContain('正在检索资料');
    expect(html).not.toContain('组织学习反馈');
    expect(html).not.toContain('查看分析过程');
    expect(html).not.toContain('深读文本');
  });
});

const NOW = Date.parse('2026-11-17T10:00:00.000Z');

function taskSnapshot(overrides: Partial<TaskStatusData> = {}): TaskStatusData {
  return {
    id: 'task-1',
    kind: 'grading',
    status: 'pending',
    stage: 'queued',
    completedUnits: 0,
    totalUnits: 3,
    error: null,
    updatedAt: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  };
}

describe('任务反馈状态 · 已恢复提示', () => {
  it('刷新后挂载的旧非终态快照显示“任务已恢复”，并继续展示真实阶段', () => {
    const html = renderToStaticMarkup(createElement(TaskStatus, {
      initial: taskSnapshot({ status: 'running', stage: 'revision_saved', completedUnits: 1 }),
    }));
    expect(html).toContain('任务已恢复，正在继续执行。');
    expect(html).toContain('稿件已保存');
    expect(html).toContain('已完成 1/3 个处理步骤');
  });

  it('本会话刚创建的新鲜快照不显示“任务已恢复”', () => {
    const html = renderToStaticMarkup(createElement(TaskStatus, {
      initial: taskSnapshot({ updatedAt: new Date(Date.now() - 1_000).toISOString() }),
    }));
    expect(html).not.toContain('任务已恢复');
    expect(html).toContain('等待开始');
  });

  it('终态快照不显示“任务已恢复”，失败任务保留重试按钮', () => {
    const html = renderToStaticMarkup(createElement(TaskStatus, {
      initial: taskSnapshot({ status: 'failed', stage: 'report_pending', completedUnits: 2, error: '生成内容未通过完整性校验' }),
    }));
    expect(html).not.toContain('任务已恢复');
    expect(html).toContain('任务失败');
    expect(html).toContain('重试任务');
    // 失败终态不沿用旧 stage 文案。
    expect(html).not.toContain('已保存稿件，等待评分');
  });
});

describe('任务反馈状态 · 30 单元上限不阻断长任务', () => {
  it('打满单轮上限且未终态时仍需排下一轮推进', () => {
    expect(needsNextBurst('running', MAX_RUNS_PER_SESSION, MAX_RUNS_PER_SESSION)).toBe(true);
    expect(needsNextBurst('running', MAX_RUNS_PER_SESSION - 1, MAX_RUNS_PER_SESSION)).toBe(false);
    expect(needsNextBurst('complete', MAX_RUNS_PER_SESSION, MAX_RUNS_PER_SESSION)).toBe(false);
    expect(needsNextBurst('failed', MAX_RUNS_PER_SESSION, MAX_RUNS_PER_SESSION)).toBe(false);
  });

  it('快照恢复判定只看时间戳与终态', () => {
    const stale = taskSnapshot();
    expect(isResumedSnapshot(stale, NOW)).toBe(true);
    expect(isResumedSnapshot({ ...stale, updatedAt: new Date(NOW - 5_000).toISOString() }, NOW)).toBe(false);
    expect(isResumedSnapshot({ ...stale, status: 'failed' }, NOW)).toBe(false);
    expect(isResumedSnapshot({ ...stale, status: 'complete' }, NOW)).toBe(false);
    expect(isResumedSnapshot({ ...stale, updatedAt: undefined }, NOW)).toBe(false);
  });
});

describe('任务反馈状态 · 终态快照自愈对比', () => {
  it('终态快照与服务端状态不一致时应用服务端值', () => {
    const current = taskSnapshot({ status: 'failed' });
    const retriedElsewhere = taskSnapshot({ status: 'running', updatedAt: new Date(NOW).toISOString() });
    expect(taskSnapshotChanged(current, retriedElsewhere)).toBe(true);
    expect(taskSnapshotChanged(current, current)).toBe(false);
    // 仅状态变化也视为变化（多端推进到 running/failed 之间来回时 updatedAt 可能相同）。
    expect(taskSnapshotChanged(current, { ...current, status: 'running' })).toBe(true);
  });
});
