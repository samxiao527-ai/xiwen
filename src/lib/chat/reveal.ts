/** 输出渐显节奏：自适应每步字数，让短回答从容、长回答不拖沓。 */
const TARGET_TICKS = 90;
const TICK_MS = 28;
const MIN_INTERVAL_MS = 16;
const MAX_INTERVAL_MS = 30;

export interface RevealPlan {
  chunkSize: number;
  intervalMs: number;
}

export function getRevealPlan(totalGraphemes: number): RevealPlan {
  const total = Math.max(0, totalGraphemes);
  if (total === 0) return { chunkSize: 1, intervalMs: TICK_MS };
  if (total <= 36) {
    return {
      chunkSize: 1,
      intervalMs: Math.max(MIN_INTERVAL_MS, Math.min(MAX_INTERVAL_MS, 900 / total)),
    };
  }
  return { chunkSize: Math.max(1, Math.ceil(total / TARGET_TICKS)), intervalMs: TICK_MS };
}

/** 在句末、分句与换行处留一点停顿，避免匀速打字机的机械感。 */
export function revealDelayFor(lastGrapheme: string, baseIntervalMs: number): number {
  if (/[。！？!?…]/u.test(lastGrapheme)) return baseIntervalMs + 72;
  if (/[，；：,;:、]/u.test(lastGrapheme)) return baseIntervalMs + 24;
  if (lastGrapheme === '\n') return baseIntervalMs + 48;
  return baseIntervalMs;
}
