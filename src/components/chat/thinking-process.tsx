'use client';

import { Check, ChevronDown, LoaderCircle, Minus } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { chatStageText } from './pending-stages';
import type { ReplyTraceStep } from '@/lib/chat/reply-trace';

export function formatThinkingDuration(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = safe / 1000;
  if (totalSeconds < 59.95) return `${totalSeconds.toFixed(1)} 秒`;
  const rounded = Math.round(totalSeconds);
  return `${Math.floor(rounded / 60)} 分 ${rounded % 60} 秒`;
}

const STOPPED_LABEL: Record<ReplyTraceStep['stage'], string> = {
  understanding: '问题理解中断',
  retrieving: '资料检索未完成',
  generating: '回答生成未完成',
};

function useElapsedMs(startedAt: number | undefined, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [active, startedAt]);

  if (!active || startedAt === undefined) return 0;
  return Math.max(0, now - startedAt);
}

/**
 * 思考过程区（参考 WorkBuddy / DSH 的折叠思考块）：
 * - 进行中：展开、带流光标题、旋转指示与实时计时，只列出服务端真实发生的阶段事件；
 * - 完成后：默认收起为一行「已完成思考 · 用时」，可点击展开回看各阶段与耗时。
 */
export function AssistantThinking({
  steps,
  durationMs = 0,
  live = false,
  startedAt,
}: {
  steps: ReplyTraceStep[];
  durationMs?: number;
  live?: boolean;
  startedAt?: number;
}) {
  const [open, setOpen] = useState(live);
  const panelId = useId();
  const elapsedMs = useElapsedMs(startedAt, live);
  const shownMs = live ? elapsedMs : durationMs;

  return (
    <section
      className={`assistant-thinking ${live ? 'is-live' : 'is-done'}${open ? ' is-open' : ''}`}
      aria-label="思考过程"
    >
      <button
        type="button"
        className="assistant-thinking__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {live ? (
          <span className="assistant-thinking__icon" aria-hidden="true">
            <LoaderCircle size={15} className="thinking-spinner" />
          </span>
        ) : null}
        <span
          className="assistant-thinking__label"
          role={live ? 'status' : undefined}
          aria-live={live ? 'polite' : undefined}
        >
          {live ? '正在思考' : '已完成思考'}
        </span>
        <span className="assistant-thinking__timer" aria-hidden="true">用时 {formatThinkingDuration(shownMs)}</span>
        <ChevronDown size={15} className="assistant-thinking__chevron" aria-hidden="true" />
      </button>
      <div id={panelId} className="assistant-thinking__panel" hidden={!open}>
        {steps.length > 0 ? (
          <ol className="thinking-steps">
            {steps.map((step) => {
              const complete = step.state === 'completed';
              const active = live && !complete;
              return (
                <li key={step.stage} className={`thinking-step ${complete ? 'is-complete' : active ? 'is-active' : 'is-stopped'}`}>
                  <span className="thinking-step__marker" aria-hidden="true">
                    {complete
                      ? <Check size={13} strokeWidth={2.4} />
                      : active
                        ? <LoaderCircle size={13} className="thinking-spinner" />
                        : <Minus size={13} />}
                  </span>
                  <span className="thinking-step__label">
                    {complete || live ? chatStageText(step) : STOPPED_LABEL[step.stage]}
                  </span>
                  {!live && typeof step.durationMs === 'number' ? (
                    <span className="thinking-step__duration">{formatThinkingDuration(step.durationMs)}</span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        {live && steps.length === 0 ? <p className="assistant-thinking__waiting">正在等待回复</p> : null}
      </div>
    </section>
  );
}
