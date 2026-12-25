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
import { POST as askRoute } from '@/app/api/ask/route';
import { POST as uploadsRoute } from '@/app/api/uploads/route';
import { GET as conversationsRoute } from '@/app/api/conversations/route';
import { GET as conversationDetailRoute } from '@/app/api/conversations/[id]/route';
import { createTask, runNextTaskUnit } from '@/lib/tasks/runner';
import { saveQaResult } from '@/lib/qa/store';
// 试点权限由本地测试授权记录提供，不经过任何支付权益。

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};

const gradingSlots = {
  assessmentType: 'paper2', level: 'SL',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'],
  content: '作者甲通过寒冷与夜晚的意象表现孤独，节奏缓慢而克制。'.repeat(3),
};

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const asOwner = (id: string) => ({ params: Promise.resolve({ id }) });

interface ChatResponse {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  replayed: boolean;
  message: string;
  warning: unknown;
  decision: {
    kind: string;
    reportId?: string;
    essayId?: string;
    readingList?: Array<{ title: string }>;
    context: { currentObject: { type: string; id: string } | null; pendingScope: { id: string } | null };
    task?: { id: string; status: string };
    structured?: { reportHandoff?: boolean; reportDraft?: GradingInput };
  };
}

async function seedEssay(title: string, content: string, works: [string, string] = ['作品甲', '作品乙']) {
  const { data: essay } = await admin.from('essays').insert({
    user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title,
  }).select('id').single();
  if (!essay) throw new Error('作文创建失败');
  const { error } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: userId, revision_number: 1,
    input: {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。', works, content,
    },
    origin: 'submitted',
  });
  if (error) throw error;
  return essay.id as string;
}

describe.skipIf(!enabled)('统一聊天 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `chat-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `chat-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
    const { error: pilotError } = await admin.from('pilot_access_grants').insert({
      user_id: userId, institution_name: '集成测试机构', status: 'active', granted_by: 'chat-api-test',
    });
    expect(pilotError).toBeNull();
  });

  beforeEach(async () => {
    // 每个旧用例独立验证原功能；免费配额由 usage-limits.test.ts 专项覆盖。
    await admin.from('usage_events').delete().eq('user_id', userId);
    await admin.from('usage_reservations').delete().eq('user_id', userId);
    await admin.from('usage_counters').delete().eq('user_id', userId);
    generate.mockReset();
    answer.mockReset();
    grade.mockReset();
    // 模拟答疑结果：聊天路径由聊天层统一持久化（与生产中的 no-save 包装一致）；
    // 旧 /api/ask 路径经真实 saveQaResult 持久化，以验证去重。
    answer.mockImplementation(async (input: {
      userId: string;
      conversationId?: string;
      question: string;
      paragraph?: string;
      clientRequestId?: string;
    }) => {
      const result = {
        kind: 'answer' as const,
        message: '',
        claims: [{
          text: '作者意图应先点明修辞手法，再解释其效果。',
          citations: [{ chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 12, pageEnd: 12, excerpt: '作者意图……', kind: 'official_guide' as const }],
        }],
      };
      if (input.conversationId) {
        return { ...result, conversationId: input.conversationId, messageId: 'qa-in-chat' };
      }
      const saved = await saveQaResult({
        userId: input.userId,
        question: input.question,
        clientRequestId: input.clientRequestId,
        result,
      });
      return { ...result, ...saved };
    });
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('答疑消息持久化为结构化内容，并支持 client_request_id 去重', async () => {
    generate.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] });
    const body = { content: '作者意图怎么写？', clientRequestId: 'req-qa-1' };
    const first = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(first.conversationId).toBeTruthy();
    expect(first.decision.kind).toBe('reply');
    expect(first.message).toContain('作者意图应先点明修辞手法');
    expect(first.replayed).toBe(false);

    const messages = await admin.from('messages').select('role,kind,structured_content,client_request_id')
      .eq('conversation_id', first.conversationId).order('created_at');
    expect(messages.data).toHaveLength(2);
    expect(messages.data?.[0]).toMatchObject({ role: 'user', kind: 'question', client_request_id: 'req-qa-1' });
    expect(messages.data?.[1]).toMatchObject({ role: 'assistant', kind: 'answer' });
    expect(messages.data?.[1].structured_content).toMatchObject({ kind: 'reply' });

    generate.mockClear();
    const second = await (await chatRoute(post('/api/chat', { ...body, conversationId: first.conversationId }))).json() as ChatResponse;
    expect(second.replayed).toBe(true);
    expect(second.assistantMessageId).toBe(first.assistantMessageId);
    expect(generate).not.toHaveBeenCalled();
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', first.conversationId);
    expect(count).toBe(2);
  });

  it('对话列表与详情可用，且不能读取他人对话', async () => {
    generate.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] });
    const sent = await (await chatRoute(post('/api/chat', { content: '作者意图怎么写？' }))).json() as ChatResponse;

    const list = await conversationsRoute();
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { conversations: Array<{ id: string }> };
    expect(listed.conversations.map((conversation) => conversation.id)).toContain(sent.conversationId);

    const detail = await conversationDetailRoute(new Request('http://localhost/api/conversations/x'), asOwner(sent.conversationId));
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as { conversation: { id: string }; messages: Array<{ role: string }> };
    expect(detailBody.conversation.id).toBe(sent.conversationId);
    expect(detailBody.messages.map((message) => message.role)).toEqual(['user', 'assistant']);

    authState.userId = otherUserId;
    const foreign = await conversationDetailRoute(new Request('http://localhost/api/conversations/x'), asOwner(sent.conversationId));
    expect(foreign.status).toBe(404);
    authState.userId = userId;
  });

  it('聊天内批改交接完整材料到详细报告，不提前创建 revision/report/task', async () => {
    generate.mockResolvedValue({ demands: [{ task: 'grade_essay', slots: gradingSlots }] });
    const snapshot = async () => {
      const [revisions, reports, tasks] = await Promise.all([
        admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('reports').select('id', { count: 'exact', head: true }).eq('user_id', userId),
        admin.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      ]);
      return [revisions.count, reports.count, tasks.count];
    };
    const before = await snapshot();
    const body = { content: '帮我批改这篇 Paper 2，SL。', clientRequestId: 'req-grade-1' };
    const sent = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(sent.decision.kind).toBe('reply');
    expect(sent.message).toContain('详细报告');
    expect(sent.decision.structured).toMatchObject({ reportHandoff: true });
    expect(sent.decision.structured?.reportDraft).toEqual({ course: 'language_literature', ...gradingSlots });
    expect(sent.decision.reportId).toBeUndefined();
    expect(sent.decision.task).toBeUndefined();
    expect(sent.decision.context.currentObject).toBeNull();
    expect(grade).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);

    const context = await admin.from('conversations').select('context').eq('id', sent.conversationId).single();
    expect(context.data?.context?.currentObject).toBeNull();
  });

  it('跨作文分析先返回范围清单，确认后才创建锚定任务', async () => {
    // 用独特的作品名限定范围，避免与其他用例创建的作文互相干扰。
    await seedEssay('聊天分析甲', '作者甲以寒冷意象表现孤独。', ['作品丙', '作品丁']);
    await seedEssay('聊天分析乙', '作者乙以叙事视角拉远距离。', ['作品丙', '作品丁']);
    generate.mockResolvedValue({ demands: [{ task: 'cross_essay_analysis', slots: { days: 30, worksFilter: ['作品丙', '作品丁'] } }] });

    const scope = await (await chatRoute(post('/api/chat', { content: '我最近 30 天关于作品丙和作品丁的作文有什么共同问题？', clientRequestId: 'req-scope-1' }))).json() as ChatResponse;
    expect(scope.decision.kind).toBe('analysis_scope');
    expect(scope.decision.readingList?.map((item) => item.title).sort()).toEqual(['聊天分析乙', '聊天分析甲'].sort());
    const { count: tasksBefore } = await admin.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', 'cross_essay_analysis');
    expect(tasksBefore).toBe(0);
    const pendingScope = scope.decision.context.pendingScope;
    expect(pendingScope).toBeTruthy();

    generate.mockResolvedValue({ demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] });
    const confirmed = await (await chatRoute(post('/api/chat', {
      content: '确认',
      conversationId: scope.conversationId,
      confirmation: { id: pendingScope!.id, accept: true },
    }))).json() as ChatResponse;
    expect(confirmed.decision.kind).toBe('task_created');

    const { data: taskRow } = await admin.from('tasks').select('id,input').eq('user_id', userId).eq('kind', 'cross_essay_analysis').single();
    // 相对请求原样保留；asOf 与 expectedRevisionIds 为服务端契约，由 Task 4 固定快照集合。
    const taskInput = taskRow?.input as Record<string, unknown>;
    expect(taskInput.days).toBe(30);
    expect(taskInput.works).toEqual(['作品丙', '作品丁']);
    expect(typeof taskInput.asOf).toBe('string');
    expect((taskInput.expectedRevisionIds as string[]).length).toBe(2);
    const firstUnit = await runNextTaskUnit(taskRow!.id as string, userId);
    expect(firstUnit.completedUnits).toBe(1);
    const { count: snapshotCount } = await admin.from('analysis_task_revisions').select('id', { count: 'exact', head: true }).eq('task_id', taskRow!.id);
    expect(snapshotCount).toBe(2);
  });

  it('记忆管理与读取接入聊天路径', async () => {
    generate.mockResolvedValue({ demands: [{ task: 'memory_manage', slots: { memoryOperation: 'add', memoryCategory: 'preference', memoryContent: '我的默认级别是 SL' } }] });
    const saved = await (await chatRoute(post('/api/chat', { content: '记住，我的默认级别是 SL。' }))).json() as ChatResponse;
    expect(saved.decision.kind).toBe('memory_result');
    expect(saved.message).toContain('已记住');
    const { data: memoryRow } = await admin.from('learning_memories').select('content').eq('user_id', userId).eq('kind', 'explicit').eq('category', 'preference').single();
    expect(memoryRow?.content).toContain('SL');

    generate.mockResolvedValue({ demands: [{ task: 'memory_manage', slots: { memoryOperation: 'list' } }] });
    const listed = await (await chatRoute(post('/api/chat', { content: '你记住了哪些内容？', conversationId: saved.conversationId }))).json() as ChatResponse;
    expect(listed.decision.kind).toBe('memory_result');
    expect(listed.message).toContain('默认级别');
  });

  it('旧 /api/ask 保持可用并按 clientRequestId 去重', async () => {
    const first = await askRoute(post('/api/ask', { question: '作者意图怎么写？', clientRequestId: 'ask-1' })) as Response;
    expect(first.status).toBe(200);
    const firstBody = await first.json() as { conversationId: string; messageId: string };
    const second = await askRoute(post('/api/ask', { question: '作者意图怎么写？', clientRequestId: 'ask-1' })) as Response;
    const secondBody = await second.json() as { conversationId: string; messageId: string };
    expect(secondBody.messageId).toBe(firstBody.messageId);
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', firstBody.conversationId);
    expect(count).toBe(2);
  });

  it('上传限制实际读取后的体积，不只信声明头', async () => {
    const boundary = '----uploadboundary';
    const bigBody = `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="big.txt"\r\ncontent-type: text/plain\r\n\r\n${'x'.repeat(6_400_000)}\r\n--${boundary}--\r\n`;
    const lying = new Request('http://localhost/api/uploads', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': '200' },
      body: bigBody,
    });
    const rejected = await uploadsRoute(lying) as Response;
    expect(rejected.status).toBe(413);

    const honestBig = new Request('http://localhost/api/uploads', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="big.pdf"\r\ncontent-type: application/pdf\r\n\r\n${'x'.repeat(5 * 1024 * 1024 + 1)}\r\n--${boundary}--\r\n`,
    });
    const tooLarge = await uploadsRoute(honestBig) as Response;
    expect(tooLarge.status).toBe(400);
    expect((await tooLarge.json()).error).toContain('5 MiB');

    const ok = await uploadsRoute(new Request('http://localhost/api/uploads', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="essay.txt"\r\ncontent-type: text/plain\r\n\r\n第一段作文正文。\r\n--${boundary}--\r\n`,
    })) as Response;
    expect(ok.status).toBe(200);
    expect((await ok.json()).text).toContain('第一段作文正文');
  });

  it('问候消息直接返回完整能力列表，不调用意图模型', async () => {
    const body = { content: '你好', clientRequestId: 'req-cap-1' };
    const response = await (await chatRoute(post('/api/chat', body))).json() as ChatResponse;
    expect(response.decision.kind).toBe('reply');
    expect(response.message).toContain('批改作文');
    expect(response.message).toContain('知识答疑');
    expect(response.message).toContain('段落点评');
    expect(response.message).toContain('跨作文分析');
    expect(generate).not.toHaveBeenCalled();
  });

  it('未登录请求被拒绝', async () => {
    authState.userId = '';
    const response = await chatRoute(post('/api/chat', { content: '你好' })) as Response;
    expect(response.status).toBe(401);
    authState.userId = userId;
  });

  it('任务创建接口仍可被聊天长任务复用', async () => {
    const task = await createTask({
      userId, kind: 'cross_essay_analysis', idempotencyKey: `chat-extra-${crypto.randomUUID()}`, input: { days: 7 },
    });
    expect(task.kind).toBe('cross_essay_analysis');
  });
});
