'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisResult } from '@/lib/analysis/schema';
import { taskStageLabel, toUserErrorMessage } from '@/lib/ui-errors';
import { AnalysisResultCard } from './analysis-result';
import { ReportCard } from './report-card';

export interface TaskStatusData {
  id: string;
  kind: string;
  status: string;
  stage: string;
  completedUnits: number;
  totalUnits: number | null;
  error: string | null;
  leaseExpiresAt?: string | null;
  result?: Record<string, unknown> | null;
  updatedAt?: string;
}

const TERMINAL_STATUSES = new Set(['complete', 'failed', 'cancelled']);
const KIND_LABELS: Record<string, string> = {
  grading: '作文批改',
  cross_essay_analysis: '跨作文分析',
};
function stageLabel(task: TaskStatusData): string {
  return taskStageLabel(task.stage);
}

// 每个请求最多推进的单元数：有界执行，避免单个页面长时间占用任务。
const MAX_RUNS_PER_SESSION = 30;
const RETRY_DELAY_MS = 5_000;

export function TaskStatus({ initial }: { initial: TaskStatusData }) {
  const [task, setTask] = useState(initial);
  const [actionError, setActionError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const advanceBusy = useRef(false);
  const actionBusy = useRef(false);
  const stopped = useRef(false);
  const retryTimer = useRef<number | null>(null);
  const taskRef = useRef(initial);
  useEffect(() => {
    taskRef.current = task;
  }, [task]);

  const kindLabel = KIND_LABELS[task.kind] ?? '任务';

  const patch = useCallback((next: TaskStatusData) => {
    // 停止（取消/卸载）之后，迟到的 run 或轮询响应不得把终态覆盖回执行中。
    if (stopped.current && next.status !== 'cancelled') return;
    // 同步刷新 ref：retry/cancel 后立即推进时不能读到上一刻的终态。
    taskRef.current = next;
    setTask(next);
    if (next.status === 'complete') setAnnouncement(`${KIND_LABELS[next.kind] ?? '任务'}完成`);
    else if (next.status === 'failed') setAnnouncement(`任务失败：${toUserErrorMessage(next.error, 'task')}`);
    else setAnnouncement(stageLabel(next));
  }, []);

  const advance = useCallback(function advanceTask(): Promise<void> {
    if (advanceBusy.current || stopped.current) return Promise.resolve();
    const current = taskRef.current;
    if (TERMINAL_STATUSES.has(current.status)) return Promise.resolve();
    advanceBusy.current = true;
    setActionError('');
    return (async () => {
      try {
        let guard = 0;
        while (guard < MAX_RUNS_PER_SESSION && !stopped.current) {
          const response = await fetch(`/api/tasks/${current.id}/run`, { method: 'POST' });
          const data = await response.json().catch(() => ({})) as { task?: TaskStatusData; error?: string };
          if (!response.ok || !data.task) {
            throw new Error(data.error ?? '暂时无法推进任务，请检查网络后重试');
          }
          // 取消已落地时，正在在途的 run 响应（即使状态是 running）一律忽略，
          // 否则会把 cancelled 覆盖回执行中，且 stopped 会阻止后续恢复，永久卡死。
          if (stopped.current || taskRef.current.status === 'cancelled') return;
          patch(data.task);
          if (TERMINAL_STATUSES.has(data.task.status)) return;
          const retryAt = Date.parse(data.task.leaseExpiresAt ?? '');
          if (data.task.status === 'pending' && Number.isFinite(retryAt) && retryAt > Date.now()) {
            retryTimer.current = window.setTimeout(() => { void advanceTask(); }, retryAt - Date.now() + 50);
            return;
          }
          guard += 1;
        }
      } catch (cause) {
        setActionError(toUserErrorMessage(cause, 'task'));
        if (!stopped.current) {
          retryTimer.current = window.setTimeout(() => { void advanceTask(); }, RETRY_DELAY_MS);
        }
      } finally {
        advanceBusy.current = false;
      }
    })();
  }, [patch]);

  useEffect(() => {
    stopped.current = false;
    if (!TERMINAL_STATUSES.has(initial.status)) void advance();
    // 轮询兜底：其他会话推进同一任务时，本页面也能看到最新状态。
    const poll = window.setInterval(() => {
      const current = taskRef.current;
      if (TERMINAL_STATUSES.has(current.status) || advanceBusy.current || stopped.current) return;
      void (async () => {
        try {
          const response = await fetch(`/api/tasks/${current.id}`);
          const data = await response.json().catch(() => ({})) as { task?: TaskStatusData };
          if (data.task && data.task.updatedAt !== current.updatedAt) patch(data.task);
        } catch {
          // 轮询失败保持现状，推进循环会重试。
        }
      })();
    }, 5_000);
    return () => {
      stopped.current = true;
      window.clearInterval(poll);
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current);
    };
  }, [initial.id, initial.status, advance, patch]);

  async function retry() {
    if (actionBusy.current || stopped.current) return;
    actionBusy.current = true;
    setActionError('');
    try {
      const response = await fetch(`/api/tasks/${task.id}/retry`, { method: 'POST' });
      const data = await response.json().catch(() => ({})) as { task?: TaskStatusData; error?: string };
      if (!response.ok || !data.task) throw new Error(data.error ?? '暂时无法重试任务，请稍后重试');
      patch(data.task);
      await advance();
    } catch (cause) {
      setActionError(toUserErrorMessage(cause, 'task'));
    } finally {
      actionBusy.current = false;
    }
  }

  async function cancel() {
    if (actionBusy.current || stopped.current) return;
    actionBusy.current = true;
    setActionError('');
    try {
      const response = await fetch(`/api/tasks/${task.id}/cancel`, { method: 'POST' });
      const data = await response.json().catch(() => ({})) as { task?: TaskStatusData; error?: string };
      if (!response.ok || !data.task) throw new Error(data.error ?? '暂时无法取消任务，请稍后重试');
      stopped.current = true;
      patch(data.task);
      setAnnouncement('任务已取消');
    } catch (cause) {
      setActionError(toUserErrorMessage(cause, 'task'));
    } finally {
      actionBusy.current = false;
    }
  }

  const analysis = task.status === 'complete' && task.kind === 'cross_essay_analysis'
    ? task.result?.analysis as AnalysisResult | undefined
    : undefined;
  const reportId = task.status === 'complete' && task.kind === 'grading'
    ? (typeof task.result?.reportId === 'string' ? task.result.reportId : undefined)
    : undefined;

  return (
    <section className={`task-status${task.status === 'complete' ? ' is-complete' : ''}`} aria-label={kindLabel}>
      <p className="task-kind">{kindLabel}</p>
      <p className="task-stage" key={`${task.status}-${task.stage}`}>
        {task.status === 'complete' ? `${kindLabel}完成` : task.status === 'failed' ? '任务失败' : task.status === 'cancelled' ? '已取消' : stageLabel(task)}
      </p>
      {typeof task.totalUnits === 'number' && task.totalUnits > 0 ? (
        <>
          <progress
            value={Math.min(task.completedUnits, task.totalUnits)}
            max={task.totalUnits}
            aria-label={`${kindLabel}进度`}
          />
          <p className="task-units">已完成 {task.completedUnits}/{task.totalUnits} 个处理步骤</p>
        </>
      ) : null}
      {task.status === 'failed' ? (
        <p className="task-failed" role="alert">
          任务失败：{toUserErrorMessage(task.error, 'task')} 你的原文与已保存内容不受影响，可以安全重试。
        </p>
      ) : null}
      {actionError ? <p className="task-error" role="alert">{actionError}</p> : null}
      {task.status === 'cancelled' ? (
        <p className="task-cancelled">已取消。已生成的稿件与报告已保留，未开始执行的部分不再运行。</p>
      ) : null}
      <div className="task-actions">
        {task.status === 'failed' ? (
          <button type="button" className="button button-secondary" onClick={() => void retry()}>重试任务</button>
        ) : null}
        {task.status === 'pending' || task.status === 'running' ? (
          <button type="button" className="button button-quiet" onClick={() => void cancel()}>取消任务</button>
        ) : null}
      </div>
      <p className="task-live" role="status">{announcement}</p>
      {reportId ? (
        <ReportCard
          reportId={reportId}
          totalScore={typeof task.result?.totalScore === 'number' ? task.result.totalScore : null}
          maxScore={typeof task.result?.maxScore === 'number' ? task.result.maxScore : null}
        />
      ) : null}
      {analysis ? <AnalysisResultCard analysis={analysis} /> : null}
    </section>
  );
}
