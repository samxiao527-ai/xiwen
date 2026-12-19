function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 将实时 decision 与已扁平化的历史 structured_content 统一到同一读取契约。 */
export function normalizeStructuredContent<T>(value: T): T {
  if (!isRecord(value) || !isRecord(value.structured)) return value;
  return { ...value.structured, ...value } as T;
}
