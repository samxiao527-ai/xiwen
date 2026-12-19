export interface SubmissionKeyState {
  payload: string;
  key: string;
}

export function resolveSubmissionKey(
  current: SubmissionKeyState | null,
  payload: unknown,
  createKey: () => string = () => crypto.randomUUID(),
): SubmissionKeyState {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new Error('提交内容无法序列化');
  if (current?.payload === serialized) return current;
  return { payload: serialized, key: createKey() };
}

export function resetCancelledSubmissionKey(
  current: SubmissionKeyState | null,
  status: number,
  code?: string,
): SubmissionKeyState | null {
  return status === 409 && code === 'task_cancelled' ? null : current;
}
