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
// 跨作文分析 totalUnits 可达 102/1002：单轮上限不等于任务上限，
// 打满单轮但任务未终态时由 advance 循环尾部排下一轮继续推进。
export const MAX_RUNS_PER_SESSION = 30;
const RETRY_DELAY_MS = 5_000;
// 相邻两轮推进之间的间隔：避免 30 单元连打挤占页面。
const BURST_GAP_MS = 500;
// “任务已恢复”提示的停留时长（信息性，不阻塞）。
const RESUME_BANNER_MS = 6_000;
// 快照 updatedAt 早于此阈值视为从持久化快照恢复（区别于本会话刚创建的任务）。
export const RESUME_SNAPSHOT_STALE_MS = 15_000;

// 单轮推进打满上限后，任务未终态仍需排下一轮：禁止超限后静默停滞到刷新。
export function needsNextBurst(status: string, runsDone: number, capPerBurst: number): boolean {
  return runsDone >= capPerBurst && !TERMINAL_STATUSES.has(status);
}

// 挂载即非终态且快照明显早于当前时间：判定为刷新/重开后的任务恢复。
export function isResumedSnapshot(initial: TaskStatusData, nowMs: number = Date.now()): boolean {
  if (TERMINAL_STATUSES.has(initial.status)) return false;
  const updatedAt = Date.parse(initial.updatedAt ?? '');
  return Number.isFinite(updatedAt) && updatedAt + RESUME_SNAPSHOT_STALE_MS <= nowMs;
}

// 服务端快照与本地状态不一致（时间戳或状态变化）时需要应用服务端值：
// 终态快照自愈轮询与常规轮询共用这一比较逻辑。
export function taskSnapshotChanged(current: TaskStatusData, incoming: TaskStatusData): boolean {
  return incoming.updatedAt !== current.updatedAt || incoming.status !== current.status;
}

export function TaskStatus({ initial }: { initial: TaskStatusData }) {
  const [task, setTask] = useState(initial);
  const [actionError, setActionError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [resumed, setResumed] = useState(() => isResumedSnapshot(initial));
  const advanceBusy = useRef(false);
  const actionBusy = useRef(false);
  const stopped = useRef(false);
  const hadAdvanceError = useRef(false);
  const retryTimer = useRef<number | null>(null);
  const resumeTimer = useRef<number | null>(null);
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

  // “任务已恢复”提示：信息性展示并自动消失，不阻塞推进。
  const showResumed = useCallback(() => {
    setResumed(true);
    if (resumeTimer.current !== null) window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => {
      setResumed(false);
      resumeTimer.current = null;
    }, RESUME_BANNER_MS);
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
          // 断网/服务不可用后恢复：推进成功后提示“任务已恢复”。
          if (hadAdvanceError.current) {
            hadAdvanceError.current = false;
            showResumed();
          }
          patch(data.task);
          if (TERMINAL_STATUSES.has(data.task.status)) return;
          const retryAt = Date.parse(data.task.leaseExpiresAt ?? '');
          if (data.task.status === 'pending' && Number.isFinite(retryAt) && retryAt > Date.now()) {
            retryTimer.current = window.setTimeout(() => { void advanceTask(); }, retryAt - Date.now() + 50);
            return;
          }
          guard += 1;
        }
        // 30 单元只是单轮上限：totalUnits 可达 102/1002，任务未终态就排下一轮，
        // 禁止超限后静默停滞到下次刷新。
        if (!stopped.current && needsNextBurst(taskRef.current.status, guard, MAX_RUNS_PER_SESSION)) {
          retryTimer.current = window.setTimeout(() => { void advanceTask(); }, BURST_GAP_MS);
        }
      } catch (cause) {
        hadAdvanceError.current = true;
        setActionError(toUserErrorMessage(cause, 'task'));
        if (!stopped.current) {
          retryTimer.current = window.setTimeout(() => { void advanceTask(); }, RETRY_DELAY_MS);
        }
      } finally {
        advanceBusy.current = false;
      }
    })();
  }, [patch, showResumed]);

  // 终态快照自愈：初始快照为终态（failed/complete/cancelled）时仍做一次服务端对比，
  // 另一设备可能已重试或推进同一任务，避免本页 UI 永久停留在旧终态。
  const reconcileTerminalSnapshot = useCallback(async function reconcile() {
    try {
      const response = await fetch(`/api/tasks/${initial.id}`);
      const data = await response.json().catch(() => ({})) as { task?: TaskStatusData };
      if (stopped.current || !data.task) return;
      if (!taskSnapshotChanged(taskRef.current, data.task)) return;
      patch(data.task);
      if (!TERMINAL_STATUSES.has(data.task.status)) void advance();
    } catch {
      // 对比失败保持现状；页面刷新或手动操作仍可恢复。
    }
  }, [initial.id, patch, advance]);

  useEffect(() => {
    stopped.current = false;
    if (!TERMINAL_STATUSES.has(initial.status)) void advance();
    else void reconcileTerminalSnapshot();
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
      if (resumeTimer.current !== null) window.clearTimeout(resumeTimer.current);
    };
  }, [initial.id, initial.status, advance, patch, reconcileTerminalSnapshot]);

  async function retry() {
    if (actionBusy.current || stopped.current) return;
    actionBusy.current = true;
    setRetrying(true);
    setActionError('');
    setAnnouncement('正在重试任务');
    try {
      const response = await fetch(`/api/tasks/${task.id}/retry`, { method: 'POST' });
      const data = await response.json().catch(() => ({})) as { task?: TaskStatusData; error?: string };
      if (!response.ok || !data.task) throw new Error(data.error ?? '暂时无法重试任务，请稍后重试');
      patch(data.task);
      await advance();
    } catch (cause) {
      setActionError(toUserErrorMessage(cause, 'task'));
    } finally {
      setRetrying(false);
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
    <section
      className={`task-status${task.status === 'complete' ? ' is-complete' : ''}`}
      aria-label={kindLabel}
      aria-busy={retrying || undefined}
    >
      <p className="task-kind">{kindLabel}</p>
      <p className="task-stage" key={`${task.status}-${task.stage}-${retrying ? 'retrying' : ''}`}>
        {retrying && task.status === 'failed'
          ? '重试中…'
          : task.status === 'complete' ? `${kindLabel}完成`
            : task.status === 'failed' ? '任务失败'
              : task.status === 'cancelled' ? '已取消'
                : stageLabel(task)}
      </p>
      {resumed && !TERMINAL_STATUSES.has(task.status) ? (
        <p className="task-resumed" role="status">任务已恢复，正在继续执行。</p>
      ) : null}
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
          // 重试期间按钮禁用但保留可访问名称：busy 标识由上方“重试中…”阶段行、
          // aria-busy 与朗读区承担；名称不变也保证连点防重（见 chat-recovery.spec）。
          <button
            type="button"
            className="button button-secondary"
            disabled={retrying}
            onClick={() => void retry()}
          >
            重试任务
          </button>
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
