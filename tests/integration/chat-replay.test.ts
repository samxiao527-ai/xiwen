import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const { authState, generate, answer, grade } = vi.hoisted(() => ({
  authState: { userId: '' as string },
  generate: vi.fn(),
  answer: vi.fn(),
  grade: vi.fn(),
}));

vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => (authState.userId
      ? Promise.resolve({ id: authState.userId, email: 'student@example.test' })
      : Promise.reject(new UnauthorizedError())),
  };
});
vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  generateChatIntent: generate,
}));
vi.mock('@/lib/qa/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/qa/service')>()),
  answerQuestion: answer,
}));
vi.mock('@/lib/grading/service', () => ({ gradeEssay: grade }));

import { POST as chatRoute } from '@/app/api/chat/route';
// 试点权限由本地测试授权记录提供，不经过任何支付权益。

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

interface ChatResponse {
  conversationId: string;
  assistantMessageId: string;
  replayed: boolean;
  message: string;
  decision?: {
    kind: string;
    structured?: { reportHandoff?: boolean; reportDraft?: GradingInput };
  };
}

describe.skipIf(!enabled)('聊天响应丢失后的安全重放（真实 Supabase）', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `chat-replay-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `chat-replay-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
    const { error: pilotError } = await admin.from('pilot_access_grants').insert({
      user_id: userId, institution_name: '集成测试机构', status: 'active', granted_by: 'chat-replay-test',
    });
    expect(pilotError).toBeNull();
  });

  beforeEach(() => {
    generate.mockReset();
    answer.mockReset();
    grade.mockReset();
    answer.mockResolvedValue({
      kind: 'answer',
      message: '',
      claims: [{ text: '作者意图应先点明修辞手法，再解释其效果。', citations: [] }],
      paragraphFeedback: null,
    });
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  const gradingSlots = (tag: string) => ({
    assessmentType: 'paper2', level: 'SL',
    question: `重放测试-${tag}`, works: [`重放甲${tag}`, `重放乙${tag}`],
    content: '作者甲通过寒冷与夜晚的意象表现孤独。'.repeat(3),
  });

  it('服务端已成功但响应丢失：原样重发命中原会话，不新增 revision/report/task', async () => {
    const requestId = `req-replay-${crypto.randomUUID()}`;
    const body = { content: '帮我批改这篇 Paper 2，SL。', clientRequestId: requestId };
    const slots = gradingSlots('A');
    generate.mockResolvedValue({ demands: [{ task: 'grade_essay', slots }] });

    const first = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(first.replayed).toBe(false);
    expect(first.decision?.kind).toBe('reply');
    expect(first.message).toContain('详细报告');
    expect(first.decision?.structured).toMatchObject({ reportHandoff: true });
    expect(first.decision?.structured?.reportDraft).toEqual({ course: 'language_literature', ...slots });

    const snapshot = async () => {
      const [tasks, revisions, reports, essays, messages] = await Promise.all([
        admin.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('reports').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('essays').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', first.conversationId),
      ]);
      return [tasks.count, revisions.count, reports.count, essays.count, messages.count].join(',');
    };
    const before = await snapshot();
    expect(before).toBe('0,0,0,0,2');

    // 响应在网络中丢失：客户端原样重发（仍未持有 conversationId，request id 复用）。
    generate.mockClear();
    const second = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(second.replayed).toBe(true);
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.assistantMessageId).toBe(first.assistantMessageId);
    expect(second.decision?.kind).toBe('reply');
    expect(second.decision?.structured).toEqual(first.decision?.structured);
    expect(second.message).toBe(first.message);
    expect(generate).not.toHaveBeenCalled();
    expect(grade).not.toHaveBeenCalled();
    expect(await snapshot()).toBe(before);
  });

  it('重放查找按用户隔离：他人持有相同 request id 也不命中原会话', async () => {
    const requestId = `req-replay-shared-${crypto.randomUUID()}`;
    const body = { content: '作者意图怎么写？', clientRequestId: requestId };
    generate.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] });
    const first = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(first.replayed).toBe(false);

    authState.userId = otherUserId;
    const foreign = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(foreign.replayed).toBe(false);
    expect(foreign.conversationId).not.toBe(first.conversationId);
    authState.userId = userId;
  });
});
