import { describe, expect, it, vi } from 'vitest';

async function submissionModule() {
  const loaded = await import('@/lib/grading/submission').catch(() => null);
  expect(loaded, '提交幂等键 helper 应存在').not.toBeNull();
  return loaded!;
}

type State = { payload: string; key: string };

const payload = {
  course: 'language_literature',
  level: 'SL',
  assessmentType: 'paper1',
  responses: [{ sourceText: '原文', guidingQuestion: '引导题', content: '作文正文' }],
};

describe('报告提交幂等键决策', () => {
  it('首次提交、网络失败和 502 重试都复用相同键', async () => {
    const { resetCancelledSubmissionKey, resolveSubmissionKey } = await submissionModule();
    const createKey = vi.fn().mockReturnValue('key-a');
    let state: State | null = null;
    state = resolveSubmissionKey(state, payload, createKey);
    const firstKey = state.key;

    // 网络失败不改变 state；下一次提交仍走同一个决策函数。
    state = resolveSubmissionKey(state, payload, createKey);
    state = resetCancelledSubmissionKey(state, 502);
    state = resolveSubmissionKey(state, payload, createKey);

    expect(state.key).toBe(firstKey);
    expect(createKey).toHaveBeenCalledTimes(1);
  });

  it('只有 payload 变化后才生成新键', async () => {
    const { resolveSubmissionKey } = await submissionModule();
    const createKey = vi.fn().mockReturnValueOnce('key-a').mockReturnValueOnce('key-b');
    let state = resolveSubmissionKey(null, payload, createKey);
    state = resolveSubmissionKey(state, payload, createKey);
    expect(state.key).toBe('key-a');
    expect(createKey).toHaveBeenCalledTimes(1);

    state = resolveSubmissionKey(state, { ...payload, level: 'HL' }, createKey);
    expect(state.key).toBe('key-b');
    expect(createKey).toHaveBeenCalledTimes(2);
  });

  it('只有明确的任务取消 409 清空键，其他冲突继续复用原键', async () => {
    const { resetCancelledSubmissionKey, resolveSubmissionKey } = await submissionModule();
    const state = resolveSubmissionKey(null, payload, () => 'key-a');
    expect(resetCancelledSubmissionKey(state, 502)).toBe(state);
    expect(resetCancelledSubmissionKey(state, 409)).toBe(state);
    expect(resetCancelledSubmissionKey(state, 409, 'attempt_conflict')).toBe(state);
    expect(resetCancelledSubmissionKey(state, 409, 'task_cancelled')).toBeNull();
    expect(resolveSubmissionKey(null, payload, () => 'key-b').key).toBe('key-b');
  });
});
