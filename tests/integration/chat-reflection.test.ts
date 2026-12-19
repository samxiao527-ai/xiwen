import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { CHAT_NDJSON_MEDIA_TYPE } from '@/lib/chat/events';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const { authState, intent, generateQa, reserveFreeQa } = vi.hoisted(() => ({
  authState: { userId: '' as string },
  intent: vi.fn(),
  generateQa: vi.fn(),
  reserveFreeQa: vi.fn(),
}));

vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => authState.userId
      ? Promise.resolve({ id: authState.userId, email: 'student@example.test' })
      : Promise.reject(new UnauthorizedError()),
  };
});
vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  generateChatIntent: intent,
}));
vi.mock('@/lib/qa/generate', () => ({ generateQaCandidate: generateQa }));
vi.mock('@/lib/usage/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/usage/service')>()),
  reserveFreeQa,
}));

import { POST as chatRoute } from '@/app/api/chat/route';
import {
  commitReportCredit,
  grantReportCredits,
  reserveReportCredit,
  type ReportCreditGrant,
} from '@/lib/entitlements/service';

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;
let userGrant: ReportCreditGrant;

const ANCHOR = 'evidence:1:A:0';
const FIRST_SOURCE = '第一篇原文唯一标记，绝不应进入第二篇反思';
const FIRST_CONTENT = '第一篇学生正文唯一标记，绝不应进入第二篇反思';
const SECOND_SOURCE = '第二篇原文以冷色与暖色并置，结尾留下沉默。';
const SECOND_CONTENT = '第二篇学生正文认为冷暖对比表现人物疏离，并提及结尾沉默。';
const UNSELECTED_CRITERION = '第二篇标准B唯一标记，不应进入选中A的反思';

function criterion(responseIndex: number, name: 'A' | 'B' | 'C' | 'D') {
  const second = responseIndex === 1;
  return {
    criterion: name,
    score: 3,
    maxScore: 5,
    reason: name === 'A'
      ? `${second ? '第二篇' : '第一篇'}标准A：已经识别作者选择，但需联系读者。`
      : second && name === 'B' ? UNSELECTED_CRITERION : `${second ? '第二篇' : '第一篇'}标准${name}评语。`,
    strengths: ['能识别关键作者选择'],
    citations: [],
    sourceEvidence: { paragraph: 1, excerpt: second ? '冷色与暖色并置' : '第一篇原文' },
    essayEvidence: { paragraph: 1, excerpt: second ? '冷暖对比表现人物疏离' : '第一篇学生正文' },
  };
}

function paper1Input(level: 'SL' | 'HL'): GradingInput {
  const responses = [{
    sourceText: `${FIRST_SOURCE}，以明亮色彩反衬人物孤独。`,
    guidingQuestion: '第一篇的色彩与构图如何建构意义？',
    content: `${FIRST_CONTENT}。学生分析明亮色彩如何反衬孤独，并联系构图。`,
  }, {
    sourceText: SECOND_SOURCE,
    guidingQuestion: '第二篇的色彩选择如何影响读者理解？',
    content: SECOND_CONTENT,
  }];
  return {
    course: 'language_literature', level, assessmentType: 'paper1',
    responses: level === 'HL' ? responses : responses.slice(0, 1),
  };
}

function paper1Report(level: 'SL' | 'HL'): GradingReport {
  const responses = (level === 'HL' ? [0, 1] : [0]).map((responseIndex) => ({
    responseIndex,
    score: 12,
    maxScore: 20,
    criteria: (['A', 'B', 'C', 'D'] as const).map((name) => criterion(responseIndex, name)),
  }));
  return {
    userId: 'pending', assessmentType: 'paper1', level, totalScore: level === 'HL' ? 24 : 12,
    maxScore: level === 'HL' ? 40 : 20,
    responses,
    suggestions: responses.map((response) => ({
      responseIndex: response.responseIndex,
      paragraph: 1,
      problem: `${response.responseIndex === 1 ? '第二篇' : '第一篇'}建议问题唯一标记。`,
      action: '补充作者选择到读者反应的推理。',
      sourceEvidence: { paragraph: 1, excerpt: response.responseIndex === 1 ? '冷色与暖色并置' : '第一篇原文' },
      essayEvidence: { paragraph: 1, excerpt: response.responseIndex === 1 ? '冷暖对比表现人物疏离' : '第一篇学生正文' },
    })),
    nextTime: '继续联系作者选择与读者反应。',
  };
}

async function seedReport(options: {
  ownerId?: string;
  level?: 'SL' | 'HL';
  assessmentType?: 'paper1' | 'paper2';
  status?: 'pending' | 'complete' | 'failed';
  unlocked?: boolean;
} = {}) {
  const ownerId = options.ownerId ?? userId;
  const level = options.level ?? 'HL';
  const assessmentType = options.assessmentType ?? 'paper1';
  const status = options.status ?? 'complete';
  const input: GradingInput = assessmentType === 'paper1' ? paper1Input(level) : {
    course: 'language_literature', level, assessmentType: 'paper2',
    question: '比较两部作品如何表现孤独。',
    works: ['作品甲', '作品乙'],
    content: 'Paper 2 学生正文比较两位作者如何通过意象表现孤独。',
  };
  const report: GradingReport = assessmentType === 'paper1' ? paper1Report(level) : {
    userId: 'pending', assessmentType: 'paper2', level, totalScore: 15, maxScore: 30,
    responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
    suggestions: [], nextTime: '继续加强比较。',
  };
  const tag = crypto.randomUUID().slice(0, 8);
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: ownerId, course: 'language_literature', level, assessment_type: assessmentType,
    title: `反思测试-${tag}`,
  }).select('id').single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: ownerId, revision_number: 1, input, origin: 'submitted',
  }).select('id').single();
  if (revisionError) throw revisionError;
  const { data: reportRow, error: reportError } = await admin.from('reports').insert({
    revision_id: revision.id, user_id: ownerId, status,
    total_score: status === 'complete' ? report.totalScore : null,
    max_score: status === 'complete' ? report.maxScore : null,
    guide_version: 'language-literature-2021',
    report: status === 'complete' ? report : null,
  }).select('id').single();
  if (reportError) throw reportError;
  const reportId = reportRow.id as string;
  if (options.unlocked ?? true) {
    if (ownerId !== userId) throw new Error('测试只为本人报告预置权益');
    const reservation = await reserveReportCredit(userId, userGrant.orderId, `seed-${reportId}`);
    await commitReportCredit(reservation.reservationId, reservation.attemptToken, reportId);
  }
  return { reportId, essayId: essay.id as string, revisionId: revision.id as string, input, report };
}

function reflectionBody(reportId: string, requestId: string, overrides: Record<string, unknown> = {}) {
  return {
    contextObject: { type: 'report', id: reportId },
    reflection: { responseIndex: 1, anchorId: ANCHOR },
    content: '我认为第二篇的冷暖对比已经足以表现人物疏离。',
    clientRequestId: requestId,
    ...overrides,
  };
}

function post(body: unknown, ndjson = false) {
  return new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(ndjson ? { accept: CHAT_NDJSON_MEDIA_TYPE } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function insertConversation(ownerId: string, context: unknown, title = '反思冲突测试') {
  const { data, error } = await admin.from('conversations').insert({
    user_id: ownerId, title, context,
  }).select('id').single();
  if (error) throw error;
  return data.id as string;
}

async function conversationCount(ownerId: string) {
  const { count, error } = await admin.from('conversations').select('id', { count: 'exact', head: true }).eq('user_id', ownerId);
  if (error) throw error;
  return count ?? 0;
}

async function expectNoRequestSideEffects(requestId: string, ownerId: string, beforeConversations: number) {
  const { count, error } = await admin.from('messages').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).eq('client_request_id', requestId);
  if (error) throw error;
  expect(count ?? 0).toBe(0);
  expect(await conversationCount(ownerId)).toBe(beforeConversations);
  expect(generateQa).not.toHaveBeenCalled();
  expect(intent).not.toHaveBeenCalled();
  expect(reserveFreeQa).not.toHaveBeenCalled();
}

interface ChatPayload {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  replayed: boolean;
  message: string;
  decision: { kind: string; reflection?: Record<string, unknown> };
}

describe('Paper 1 学生解读后端（真实 Supabase，mock AI）', () => {
  beforeAll(async () => {
    if (!url || !serviceKey) throw new Error('反思集成测试必须连接 .env.test 中的本地 Supabase，禁止 skip');
    admin = createClient(url, serviceKey);
    const first = await admin.auth.admin.createUser({ email: `reflection-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `reflection-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
    userGrant = await grantReportCredits({
      userId, orderId: `order-${crypto.randomUUID()}`, kind: 'bundle_8_reports_90d', totalCredits: 100, expiresAt: null,
    });
  });

  beforeEach(() => {
    authState.userId = userId;
    intent.mockReset();
    generateQa.mockReset();
    reserveFreeQa.mockReset();
    intent.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '普通追问' } }] });
    generateQa.mockResolvedValue({
      claims: [
        { text: '你注意到了冷暖对比与人物疏离的联系；还需说明这种形式选择怎样引导读者反应。', citationIds: [] },
        { text: '哪一处色彩细节最能支持你对人物关系的理解？', citationIds: [] },
      ],
    });
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('HL 第二应答真实锚点成功，AI 不见第一篇且不落意图或免费配额', async () => {
    const { reportId } = await seedReport();
    const requestId = `reflection-success-${crypto.randomUUID()}`;
    const response = await chatRoute(post(reflectionBody(reportId, requestId, {
      reflection: { responseIndex: 1, anchorId: ANCHOR, reportId: crypto.randomUUID() },
    })));
    expect(response.status).toBe(200);
    const payload = await response.json() as ChatPayload;
    expect(payload.replayed).toBe(false);
    expect(payload.message).toContain('你注意到了冷暖对比');
    expect(intent).not.toHaveBeenCalled();
    expect(reserveFreeQa).not.toHaveBeenCalled();
    expect(generateQa).toHaveBeenCalledTimes(1);
    const prompt = generateQa.mock.calls[0][0] as string;
    expect(prompt).toContain(SECOND_SOURCE);
    expect(prompt).toContain(SECOND_CONTENT);
    expect(prompt).toContain('第二篇标准A');
    expect(prompt).not.toContain(FIRST_SOURCE);
    expect(prompt).not.toContain(FIRST_CONTENT);
    expect(prompt).not.toContain(UNSELECTED_CRITERION);
    expect(prompt).not.toContain('建议问题唯一标记');

    const { data: messages, error } = await admin.from('messages')
      .select('id,role,content,structured_content,client_request_id')
      .eq('conversation_id', payload.conversationId).order('created_at');
    expect(error).toBeNull();
    expect(messages).toHaveLength(2);
    expect(messages?.[0]).toMatchObject({
      id: payload.userMessageId,
      role: 'user',
      client_request_id: requestId,
      structured_content: {
        contextObject: { type: 'report', id: reportId },
        reflection: { responseIndex: 1, anchorId: ANCHOR },
      },
    });
    expect(messages?.[1]).toMatchObject({
      id: payload.assistantMessageId,
      role: 'assistant',
      structured_content: {
        reflection: {
          reportId, responseIndex: 1, anchorId: ANCHOR, userMessageId: payload.userMessageId,
        },
      },
    });
    const { data: conversation } = await admin.from('conversations').select('context').eq('id', payload.conversationId).single();
    expect(conversation?.context?.currentObject).toMatchObject({ type: 'report', id: reportId });
  });

  it('他人报告返回 404 且不创建会话、消息或调用 AI', async () => {
    const { reportId } = await seedReport();
    authState.userId = otherUserId;
    const requestId = `reflection-foreign-${crypto.randomUUID()}`;
    const before = await conversationCount(otherUserId);
    const response = await chatRoute(post(reflectionBody(reportId, requestId)));
    expect(response.status).toBe(404);
    await expectNoRequestSideEffects(requestId, otherUserId, before);
  });

  it('未解锁报告返回 402 且不创建会话、消息或调用 AI', async () => {
    const { reportId } = await seedReport({ unlocked: false });
    const requestId = `reflection-locked-${crypto.randomUUID()}`;
    const before = await conversationCount(userId);
    const response = await chatRoute(post(reflectionBody(reportId, requestId)));
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: 'payment_required' });
    await expectNoRequestSideEffects(requestId, userId, before);
  });

  it.each([
    ['pending', { status: 'pending' as const }, 400, 'report_not_ready'],
    ['failed', { status: 'failed' as const }, 400, 'report_not_ready'],
    ['Paper 2', { assessmentType: 'paper2' as const }, 400, 'not_paper1'],
    ['不存在的应答', { level: 'SL' as const }, 404, 'response_not_found'],
  ])('%s 报告在写会话前被拒绝', async (_label, options, status, code) => {
    const { reportId } = await seedReport(options);
    const requestId = `reflection-invalid-${crypto.randomUUID()}`;
    const before = await conversationCount(userId);
    const response = await chatRoute(post(reflectionBody(reportId, requestId)));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
    await expectNoRequestSideEffects(requestId, userId, before);
  });

  it('伪造 anchorId 返回 404 且不产生副作用', async () => {
    const { reportId } = await seedReport();
    const requestId = `reflection-anchor-${crypto.randomUUID()}`;
    const before = await conversationCount(userId);
    const response = await chatRoute(post(reflectionBody(reportId, requestId, {
      reflection: { responseIndex: 1, anchorId: 'evidence:1:A:99' },
    })));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'anchor_not_found' });
    await expectNoRequestSideEffects(requestId, userId, before);
  });

  it.each([
    ['普通会话', null],
    ['essay 会话', { type: 'essay', id: '22222222-2222-4222-8222-222222222222', title: '普通作文', at: '2026-12-01T00:00:00.000Z' }],
  ])('本人%s用于反思返回 409 且不覆盖上下文', async (_label, currentObject) => {
    const { reportId } = await seedReport();
    const context = { currentObject, pendingConfirmation: null, pendingScope: null };
    const conversationId = await insertConversation(userId, context);
    const requestId = `reflection-context-${crypto.randomUUID()}`;
    const response = await chatRoute(post(reflectionBody(reportId, requestId, { conversationId })));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'conversation_context_conflict' });
    const { data: conversation } = await admin.from('conversations').select('context').eq('id', conversationId).single();
    expect(conversation?.context).toEqual(context);
    expect(generateQa).not.toHaveBeenCalled();
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId);
    expect(count ?? 0).toBe(0);
  });

  it('本人其他报告会话返回 409，他人会话返回 404', async () => {
    const target = await seedReport();
    const otherReport = await seedReport();
    const otherConversation = await insertConversation(userId, {
      currentObject: { type: 'report', id: otherReport.reportId, title: '另一报告', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    const conflict = await chatRoute(post(reflectionBody(target.reportId, `reflection-other-report-${crypto.randomUUID()}`, {
      conversationId: otherConversation,
    })));
    expect(conflict.status).toBe(409);

    const foreignConversation = await insertConversation(otherUserId, {
      currentObject: { type: 'report', id: target.reportId, title: '他人会话', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    const notFound = await chatRoute(post(reflectionBody(target.reportId, `reflection-foreign-conversation-${crypto.randomUUID()}`, {
      conversationId: foreignConversation,
    })));
    expect(notFound.status).toBe(404);
    expect(generateQa).not.toHaveBeenCalled();
  });

  it('原样重试恢复原会话且只调用一次 AI，改 envelope 全部冲突', async () => {
    const target = await seedReport();
    const other = await seedReport();
    const requestId = `reflection-replay-${crypto.randomUUID()}`;
    const body = reflectionBody(target.reportId, requestId);
    const firstResponse = await chatRoute(post(body));
    expect(firstResponse.status).toBe(200);
    const first = await firstResponse.json() as ChatPayload;

    // 时间相邻的无关 assistant 不得被当成这次反思的答复。
    const { data: storedUser } = await admin.from('messages').select('created_at').eq('id', first.userMessageId).single();
    const userTime = Date.parse(storedUser!.created_at);
    await admin.from('messages').insert({
      conversation_id: first.conversationId, user_id: userId, role: 'assistant', content: '时间相邻的无关回复',
      kind: 'answer', structured_content: { kind: 'reply' }, created_at: new Date(userTime + 1_000).toISOString(),
    });
    await admin.from('messages').update({ created_at: new Date(userTime + 2_000).toISOString() }).eq('id', first.assistantMessageId);

    const replayedResponse = await chatRoute(post(body));
    expect(replayedResponse.status).toBe(200);
    const replayed = await replayedResponse.json() as ChatPayload;
    expect(replayed).toMatchObject({
      conversationId: first.conversationId,
      userMessageId: first.userMessageId,
      assistantMessageId: first.assistantMessageId,
      replayed: true,
    });
    expect(replayed.message).toContain('你注意到了冷暖对比');
    expect(generateQa).toHaveBeenCalledTimes(1);

    const changes: Array<Record<string, unknown>> = [
      { content: '同一个请求标识但正文已经改变。' },
      { contextObject: { type: 'report', id: other.reportId } },
      { reflection: { responseIndex: 0, anchorId: ANCHOR } },
      { reflection: { responseIndex: 1, anchorId: 'suggestion:1:1' } },
    ];
    for (const override of changes) {
      const conflict = await chatRoute(post(reflectionBody(target.reportId, requestId, override)));
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: 'client_request_conflict' });
    }
    const wrongConversation = await insertConversation(userId, {
      currentObject: { type: 'report', id: target.reportId, title: '另一会话', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    const boundConflict = await chatRoute(post({ ...body, conversationId: wrongConversation }));
    expect(boundConflict.status).toBe(409);
    expect(generateQa).toHaveBeenCalledTimes(1);
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('client_request_id', requestId);
    expect(count ?? 0).toBe(1);
  });

  it('待删除确认会话收到反思“确认”也不执行删除', async () => {
    const target = await seedReport();
    const unrelated = await seedReport();
    const pendingConfirmation = {
      id: crypto.randomUUID(), type: 'delete_essay', targetId: unrelated.essayId, targetLabel: '待删除作文',
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
    const conversationId = await insertConversation(userId, {
      currentObject: { type: 'report', id: target.reportId, title: '当前报告', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation, pendingScope: null,
    });
    const response = await chatRoute(post(reflectionBody(target.reportId, `reflection-confirm-${crypto.randomUUID()}`, {
      conversationId,
      reflection: { responseIndex: 0 },
      content: '确认',
    })));
    expect(response.status).toBe(200);
    const { data: essay } = await admin.from('essays').select('id').eq('id', unrelated.essayId).maybeSingle();
    expect(essay?.id).toBe(unrelated.essayId);
    const { data: conversation } = await admin.from('conversations').select('context').eq('id', conversationId).single();
    expect(conversation?.context?.pendingConfirmation).toEqual(pendingConfirmation);
    expect(intent).not.toHaveBeenCalled();
    expect(generateQa).toHaveBeenCalledTimes(1);
  });

  it('报告刷新只恢复完整匹配的问答对，伪造、孤儿和交错会话全部丢弃', async () => {
    const target = await seedReport();
    const other = await seedReport();
    const firstResponse = await chatRoute(post(reflectionBody(target.reportId, `reflection-list-a-${crypto.randomUUID()}`, {
      reflection: { responseIndex: 0 }, content: '第一篇整体上，我的判断是否成立？',
    })));
    const first = await firstResponse.json() as ChatPayload;
    const secondResponse = await chatRoute(post(reflectionBody(target.reportId, `reflection-list-b-${crypto.randomUUID()}`, {
      conversationId: first.conversationId,
    })));
    const second = await secondResponse.json() as ChatPayload;
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);

    const orphanMetadata = { reportId: target.reportId, responseIndex: 0, anchorId: null, userMessageId: crypto.randomUUID() };
    await admin.from('messages').insert({
      conversation_id: first.conversationId, user_id: userId, role: 'assistant', content: '孤儿回答不得恢复',
      kind: 'answer', structured_content: { reflection: orphanMetadata },
    });

    const { data: forgedUser, error: forgedUserError } = await admin.from('messages').insert({
      conversation_id: first.conversationId, user_id: userId, role: 'user', content: '伪造元数据的问题', kind: 'question',
      structured_content: {
        contextObject: { type: 'report', id: target.reportId }, reflection: { responseIndex: 1 },
      },
    }).select('id').single();
    if (forgedUserError) throw forgedUserError;
    await admin.from('messages').insert({
      conversation_id: first.conversationId, user_id: userId, role: 'assistant', content: '伪造元数据的回答不得恢复',
      kind: 'answer', structured_content: { reflection: { ...orphanMetadata, userMessageId: forgedUser.id } },
    });

    const otherConversation = await insertConversation(userId, {
      currentObject: { type: 'report', id: target.reportId, title: '同报告另一会话', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    await admin.from('messages').insert({
      conversation_id: otherConversation, user_id: userId, role: 'assistant', content: '跨会话回答不得恢复',
      kind: 'answer', structured_content: { reflection: { reportId: target.reportId, responseIndex: 1, anchorId: ANCHOR, userMessageId: first.userMessageId } },
    });

    const crossReportResponse = await chatRoute(post(reflectionBody(other.reportId, `reflection-list-other-${crypto.randomUUID()}`)));
    expect(crossReportResponse.status).toBe(200);

    const service = await import('@/lib/chat/service') as unknown as {
      listReportReflectionTurns?: (client: SupabaseClient, ownerId: string, reportId: string) => Promise<Array<Record<string, unknown>>>;
    };
    expect(service.listReportReflectionTurns).toBeTypeOf('function');
    if (!service.listReportReflectionTurns) return;
    const turns = await service.listReportReflectionTurns(admin, userId, target.reportId);
    expect(turns).toHaveLength(2);
    expect(turns.map((turn) => turn.userMessageId).sort()).toEqual([first.userMessageId, second.userMessageId].sort());
    expect(turns.map((turn) => turn.answer)).not.toContain('孤儿回答不得恢复');
    expect(JSON.stringify(turns)).not.toContain('伪造元数据');
    expect(JSON.stringify(turns)).not.toContain('跨会话回答');
    expect(turns[0]).toMatchObject({
      conversationId: first.conversationId, userMessageId: first.userMessageId,
      assistantMessageId: first.assistantMessageId, reportId: target.reportId,
      responseIndex: 0, anchorId: null, question: '第一篇整体上，我的判断是否成立？',
    });

    authState.userId = otherUserId;
    await expect(service.listReportReflectionTurns(admin, otherUserId, target.reportId)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('只有完整答复才可重放，不完整请求记录仍须重新通过报告授权', async () => {
    const target = await seedReport();
    const requestId = `reflection-incomplete-${crypto.randomUUID()}`;
    const body = reflectionBody(target.reportId, requestId);
    const conversationId = await insertConversation(userId, {
      currentObject: { type: 'report', id: target.reportId, title: '当前报告', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    const { error } = await admin.from('messages').insert({
      conversation_id: conversationId, user_id: userId, role: 'user', content: body.content,
      kind: 'question', client_request_id: requestId,
      structured_content: {
        contextObject: { type: 'report', id: target.reportId },
        reflection: { responseIndex: 1, anchorId: ANCHOR },
      },
    });
    expect(error).toBeNull();
    await admin.from('report_credit_reservations').update({ status: 'released' }).eq('report_id', target.reportId).eq('user_id', userId);

    const response = await chatRoute(post({ ...body, conversationId }));
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ code: 'payment_required' });
    expect(generateQa).not.toHaveBeenCalled();
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).eq('client_request_id', requestId);
    expect(count ?? 0).toBe(1);
  });

  it('NDJSON 错误事件保留 402 业务状态与代码且不产生副作用', async () => {
    const { reportId } = await seedReport({ unlocked: false });
    const requestId = `reflection-ndjson-${crypto.randomUUID()}`;
    const before = await conversationCount(userId);
    const response = await chatRoute(post(reflectionBody(reportId, requestId), true));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(CHAT_NDJSON_MEDIA_TYPE);
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events).toContainEqual(expect.objectContaining({
      type: 'error', status: 402, code: 'payment_required',
    }));
    expect(events.some((event) => event.type === 'final')).toBe(false);
    await expectNoRequestSideEffects(requestId, userId, before);
  });

  it('1000 条较旧普通 assistant 不会挤掉较新的合法批量解读', async () => {
    const target = await seedReport();
    const conversationId = await insertConversation(userId, {
      currentObject: { type: 'report', id: target.reportId, title: '历史截断测试', at: '2026-12-01T00:00:00.000Z' },
      pendingConfirmation: null, pendingScope: null,
    });
    const ordinaryMessages = Array.from({ length: 1000 }, (_, index) => ({
      conversation_id: conversationId,
      user_id: userId,
      role: 'assistant',
      content: `普通历史回答 ${index}`,
      kind: 'answer',
      structured_content: { kind: 'reply' },
      created_at: new Date(Date.parse('2026-01-01T00:00:00.000Z') + index * 1000).toISOString(),
    }));
    const { error: historyError } = await admin.from('messages').insert(ordinaryMessages);
    expect(historyError).toBeNull();

    const question = '一千条普通历史之后的合法解读问题';
    const answer = '一千条普通历史之后的合法解读回答';
    const { data: userMessage, error: userError } = await admin.from('messages').insert({
      conversation_id: conversationId, user_id: userId, role: 'user', content: question, kind: 'question',
      structured_content: {
        contextObject: { type: 'report', id: target.reportId },
        reflection: { responseIndex: 0 },
      },
    }).select('id').single();
    expect(userError).toBeNull();
    const { data: assistantMessage, error: assistantError } = await admin.from('messages').insert({
      conversation_id: conversationId, user_id: userId, role: 'assistant', content: answer, kind: 'answer',
      structured_content: {
        kind: 'reply',
        reflection: {
          reportId: target.reportId, responseIndex: 0, anchorId: null, userMessageId: userMessage!.id,
        },
      },
    }).select('id').single();
    expect(assistantError).toBeNull();

    const service = await import('@/lib/chat/service');
    const turns = await service.listReflectionTurnsForAuthorizedReports(admin, userId, [target.reportId]);
    expect(turns).toEqual([expect.objectContaining({
      conversationId,
      userMessageId: userMessage!.id,
      assistantMessageId: assistantMessage!.id,
      reportId: target.reportId,
      responseIndex: 0,
      anchorId: null,
      question,
      answer,
    })]);
  }, 60_000);

  it('1000 个额外会话与 1050 个完整问答经过真实数据库分页仍全部返回', async () => {
    const target = await seedReport();
    const fillerConversations = Array.from({ length: 1000 }, (_, index) => ({
      user_id: userId,
      title: `分页空会话 ${index}`,
      context: {},
      created_at: new Date(Date.parse('2026-01-01T00:00:00.000Z') + index * 1000).toISOString(),
    }));
    const { error: fillerError } = await admin.from('conversations').insert(fillerConversations);
    expect(fillerError).toBeNull();
    const { data: conversation, error: conversationError } = await admin.from('conversations').insert({
      user_id: userId,
      title: '1050 条完整解读分页测试',
      context: {
        currentObject: { type: 'report', id: target.reportId, title: '分页测试', at: '2026-06-01T00:00:00.000Z' },
        pendingConfirmation: null,
        pendingScope: null,
      },
      created_at: '2026-06-01T00:00:00.000Z',
    }).select('id').single();
    expect(conversationError).toBeNull();
    const conversationId = conversation!.id;

    const pairs = Array.from({ length: 1050 }, (_, index) => {
      const userMessageId = crypto.randomUUID();
      const assistantMessageId = crypto.randomUUID();
      const createdAt = Date.parse('2026-07-01T00:00:00.000Z') + index * 2000;
      return {
        userMessageId,
        assistantMessageId,
        question: `分页完整问题 ${index}`,
        answer: `分页完整回答 ${index}`,
        userRow: {
          id: userMessageId,
          conversation_id: conversationId,
          user_id: userId,
          role: 'user',
          content: `分页完整问题 ${index}`,
          kind: 'question',
          structured_content: {
            contextObject: { type: 'report', id: target.reportId },
            reflection: { responseIndex: 0, anchorId: 'evidence:0:A:0' },
          },
          created_at: new Date(createdAt).toISOString(),
        },
        assistantRow: {
          id: assistantMessageId,
          conversation_id: conversationId,
          user_id: userId,
          role: 'assistant',
          content: `分页完整回答 ${index}`,
          kind: 'answer',
          structured_content: {
            kind: 'reply',
            reflection: {
              reportId: target.reportId,
              responseIndex: 0,
              anchorId: 'evidence:0:A:0',
              userMessageId,
            },
          },
          created_at: new Date(createdAt + 1000).toISOString(),
        },
      };
    });
    const { error: usersError } = await admin.from('messages').insert(pairs.map((pair) => pair.userRow));
    expect(usersError).toBeNull();
    const { error: assistantsError } = await admin.from('messages').insert(pairs.map((pair) => pair.assistantRow));
    expect(assistantsError).toBeNull();

    const service = await import('@/lib/chat/service');
    const turns = await service.listReflectionTurnsForAuthorizedReports(admin, userId, [target.reportId]);
    expect(turns.map((turn) => turn.assistantMessageId)).toEqual(pairs.map((pair) => pair.assistantMessageId));
    expect(turns.slice(-50).map((turn) => turn.question)).toEqual(pairs.slice(-50).map((pair) => pair.question));
    expect(turns.at(-1)).toMatchObject({
      conversationId,
      userMessageId: pairs.at(-1)!.userMessageId,
      assistantMessageId: pairs.at(-1)!.assistantMessageId,
      reportId: target.reportId,
      responseIndex: 0,
      anchorId: 'evidence:0:A:0',
      question: pairs.at(-1)!.question,
      answer: pairs.at(-1)!.answer,
    });
  }, 120_000);
});
