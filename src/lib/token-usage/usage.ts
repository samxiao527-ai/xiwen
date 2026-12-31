export interface NormalizedTokenUsage {
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * 把 AI SDK 在 provider 层返回的 usage 规整成看板需要的字段。
 * 只有拿到真实计数的调用才入账；没有 usage（例如 4xx/5xx 失败）返回 null，绝不估算。
 */
export function normalizeTokenUsage(usage: unknown): NormalizedTokenUsage | null {
  if (typeof usage !== 'object' || usage === null) return null;
  const value = usage as {
    inputTokens?: unknown;
    outputTokens?: unknown;
  };
  const input = typeof value.inputTokens === 'object' && value.inputTokens !== null
    ? value.inputTokens as { total?: unknown; noCache?: unknown; cacheRead?: unknown }
    : {};
  const output = typeof value.outputTokens === 'object' && value.outputTokens !== null
    ? value.outputTokens as { total?: unknown; reasoning?: unknown }
    : {};
  const inputTotal = tokenCount(input.total);
  const outputTotal = tokenCount(output.total);
  if (inputTotal === null && outputTotal === null) return null;

  const inputTokens = inputTotal ?? 0;
  const cached = tokenCount(input.cacheRead) ?? 0;
  const cacheHitTokens = Math.min(cached, inputTokens);
  return {
    inputTokens,
    cacheHitTokens,
    cacheMissTokens: inputTokens - cacheHitTokens,
    outputTokens: outputTotal ?? 0,
    reasoningTokens: tokenCount(output.reasoning) ?? 0,
    totalTokens: inputTokens + (outputTotal ?? 0),
  };
}
