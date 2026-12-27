import type { ChatStage, ChatStageState } from './events';

export const REPLY_TRACE_VERSION = 1 as const;

export interface ReplyTraceStep {
  stage: ChatStage;
  state: ChatStageState;
  durationMs?: number;
}

/** 一次答疑回复中真实发生过的阶段轨迹（仅服务端状态事件，不含模型内部推理）。 */
export interface ReplyTrace {
  version: typeof REPLY_TRACE_VERSION;
  durationMs: number;
  steps: ReplyTraceStep[];
}

export interface ReplyTraceRecorder {
  record: (event: { stage: ChatStage; state: ChatStageState }) => void;
  snapshot: () => ReplyTrace;
}

interface RecordedStage {
  state: ChatStageState;
  startedAt: number;
  durationMs?: number;
}

/** 记录 understanding / retrieving / generating 的真实起止时间；重试同一阶段时重新计时。 */
export function createReplyTraceRecorder(now: () => number = Date.now): ReplyTraceRecorder {
  const traceStartedAt = now();
  const order: ChatStage[] = [];
  const stages = new Map<ChatStage, RecordedStage>();

  return {
    record(event) {
      const at = now();
      const existing = stages.get(event.stage);
      if (event.state === 'started') {
        if (!existing) order.push(event.stage);
        stages.set(event.stage, { state: 'started', startedAt: at });
        return;
      }
      if (!existing) {
        order.push(event.stage);
        stages.set(event.stage, { state: 'completed', startedAt: at, durationMs: 0 });
        return;
      }
      stages.set(event.stage, {
        state: 'completed',
        startedAt: existing.startedAt,
        durationMs: Math.max(0, at - existing.startedAt),
      });
    },
    snapshot() {
      const finishedAt = now();
      const steps: ReplyTraceStep[] = order.map((stage) => {
        const entry = stages.get(stage)!;
        return {
          stage,
          state: entry.state,
          ...(typeof entry.durationMs === 'number' ? { durationMs: entry.durationMs } : {}),
        };
      });
      return {
        version: REPLY_TRACE_VERSION,
        durationMs: Math.max(0, finishedAt - traceStartedAt),
        steps,
      };
    },
  };
}

const STAGES: ChatStage[] = ['understanding', 'retrieving', 'generating'];

/** 校验来自接口或历史 structured_content 的轨迹，格式不合法时返回 undefined（不渲染思考区）。 */
export function normalizeReplyTrace(value: unknown): ReplyTrace | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as { durationMs?: unknown; steps?: unknown };
  if (typeof raw.durationMs !== 'number' || !Number.isFinite(raw.durationMs) || raw.durationMs < 0) return undefined;
  if (!Array.isArray(raw.steps)) return undefined;

  const steps: ReplyTraceStep[] = [];
  const seen = new Set<ChatStage>();
  for (const item of raw.steps) {
    if (typeof item !== 'object' || item === null) continue;
    const step = item as { stage?: unknown; state?: unknown; durationMs?: unknown };
    if (!STAGES.includes(step.stage as ChatStage)) continue;
    if (step.state !== 'started' && step.state !== 'completed') continue;
    const stage = step.stage as ChatStage;
    if (seen.has(stage)) continue;
    seen.add(stage);
    const durationMs = typeof step.durationMs === 'number' && Number.isFinite(step.durationMs) && step.durationMs >= 0
      ? step.durationMs
      : undefined;
    steps.push({
      stage,
      state: step.state,
      ...(durationMs === undefined ? {} : { durationMs }),
    });
  }
  if (steps.length === 0) return undefined;
  return { version: REPLY_TRACE_VERSION, durationMs: raw.durationMs, steps };
}

/** 只把轨迹挂到真实答疑回复（structured.qa）上；其他类型回复不伪造思考过程。 */
export function attachReplyTrace<T extends { kind: string; structured?: Record<string, unknown> }>(
  decision: T,
  trace: ReplyTrace | undefined,
): T {
  if (!trace || trace.steps.length === 0) return decision;
  if (decision.kind !== 'reply' || !decision.structured) return decision;
  const qa = decision.structured.qa;
  if (typeof qa !== 'object' || qa === null || Array.isArray(qa)) return decision;
  return {
    ...decision,
    structured: {
      ...decision.structured,
      qa: { ...(qa as Record<string, unknown>), trace },
    },
  };
}
