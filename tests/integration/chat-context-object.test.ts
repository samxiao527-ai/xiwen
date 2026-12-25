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
  replayed: boolean;
  decision: {
    kind: string;
    context: { currentObject: { type: string; id: string } | null };
    structured?: {
      export?: { reportId: string; title: string };
      reportHandoff?: boolean;
      reportDraft?: GradingInput;
    };
  };
}

async function seedEssayWithRevision(ownerId: string, tag: string) {
  const input = {
    course: 'language_literature', level: 'SL' as const, assessmentType: 'paper2' as const,
    question: `旧入口题目-${tag}`, works: [`入口甲${tag}`, `入口乙${tag}`],
    content: '初稿正文：作者甲以寒冷意象表现孤独。'.repeat(3),
  };
  const { data: essay, error } = await admin.from('essays').insert({
    user_id: ownerId, course: 'language_literature', level: 'SL', assessment_type: 'paper2',
    title: `旧入口作文-${tag}`,
  }).select('id').single();
  if (error) throw error;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: ownerId, revision_number: 1, input, origin: 'submitted',
  }).select('id').single();
  if (revisionError) throw revisionError;
  return { essayId: essay.id as string, revisionId: revision.id as string, input };
}

describe.skipIf(!enabled)('聊天 contextObject 播种（旧 ?revise= / ?report= 入口）', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `chat-seed-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `chat-seed-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
    const { error: pilotError } = await admin.from('pilot_access_grants').insert({
      user_id: userId, institution_name: '集成测试机构', status: 'active', granted_by: 'chat-context-test',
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

  it('旧 revise 入口：修改稿交接详细报告，不提前新增 revision/report/task', async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const seed = await seedEssayWithRevision(userId, tag);
    const essaysBefore = (await admin.from('essays').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;
    const reportsBefore = (await admin.from('reports').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;
    const tasksBefore = (await admin.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;

    const revisedContent = '修改稿正文：作者甲以寒冷与沉默的意象交织表现孤独，结尾呼应开头。'.repeat(3);
    generate.mockResolvedValue({
      demands: [{
        task: 'grade_essay',
        slots: {
          assessmentType: 'paper2', level: 'SL',
          question: seed.input.question, works: seed.input.works, content: revisedContent,
        },
      }],
    });
    const sent = await (await chatRoute(post('/api/chat', {
      content: '这是修改稿，请再批改一次。',
      contextObject: { type: 'essay', id: seed.essayId },
      clientRequestId: `req-seed-revise-${tag}`,
    }))).json() as ChatResponse;
    expect(sent.decision.kind).toBe('reply');
    expect(sent.decision.structured).toMatchObject({ reportHandoff: true });
    expect(sent.decision.structured?.reportDraft).toEqual({ ...seed.input, content: revisedContent, essayId: seed.essayId });
    expect(sent.decision.context.currentObject).toMatchObject({ type: 'essay', id: seed.essayId });
    expect(grade).not.toHaveBeenCalled();

    const essaysAfter = (await admin.from('essays').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0;
    expect(essaysAfter).toBe(essaysBefore);
    const { data: revisions } = await admin.from('essay_revisions')
      .select('id,revision_number,input').eq('essay_id', seed.essayId).order('revision_number');
    expect(revisions).toHaveLength(1);
    expect(revisions?.[0]).toMatchObject({ revision_number: 1 });
    expect((revisions?.[0].input as { content: string }).content).toBe(seed.input.content);
    expect((await admin.from('reports').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0).toBe(reportsBefore);
    expect((await admin.from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', userId)).count ?? 0).toBe(tasksBefore);
  });

  it('旧 report 入口：播种 report 后“导出这份报告”命中当前报告', async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const seed = await seedEssayWithRevision(userId, tag);
    const { data: reportRow, error } = await admin.from('reports').insert({
      revision_id: seed.revisionId, user_id: userId, status: 'complete',
      total_score: 15, max_score: 30, guide_version: 'language-literature-2021',
      report,
    }).select('id').single();
    if (error) throw error;

    generate.mockResolvedValue({ demands: [{ task: 'report_history', slots: { reportAction: 'export' } }] });
    const sent = await (await chatRoute(post('/api/chat', {
      content: '导出这份报告',
      contextObject: { type: 'report', id: reportRow.id as string },
      clientRequestId: `req-seed-report-${tag}`,
    }))).json() as ChatResponse;
    expect(sent.decision.kind).toBe('reply');
    expect(sent.decision.context.currentObject).toMatchObject({ type: 'report', id: reportRow.id as string });
    expect(sent.decision.structured?.export?.reportId).toBe(reportRow.id as string);
  });

  it('播种对象必须属于当前用户：他人对象被拒绝进入会话上下文', async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const foreign = await seedEssayWithRevision(otherUserId, tag);
    generate.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] });
    const sent = await (await chatRoute(post('/api/chat', {
      content: '作者意图怎么写？',
      contextObject: { type: 'essay', id: foreign.essayId },
      clientRequestId: `req-seed-foreign-${tag}`,
    }))).json() as ChatResponse;
    expect(sent.decision.context.currentObject).toBeNull();
    const { data: conversation } = await admin.from('conversations').select('context').eq('id', sent.conversationId).single();
    expect((conversation?.context as { currentObject: unknown }).currentObject).toBeNull();
    // 他人作文 untouched。
    const { count } = await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('essay_id', foreign.essayId);
    expect(count).toBe(1);
  });

  it('已有会话的上下文不被客户端播种覆盖', async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const first = await seedEssayWithRevision(userId, tag);
    const second = await seedEssayWithRevision(userId, `${tag}x`);
    generate.mockResolvedValue({
      demands: [{
        task: 'grade_essay',
        slots: {
          assessmentType: 'paper2', level: 'SL',
          question: first.input.question, works: first.input.works, content: first.input.content,
        },
      }],
    });
    const graded = await (await chatRoute(post('/api/chat', {
      content: '帮我批改这篇 Paper 2，SL。',
      contextObject: { type: 'essay', id: first.essayId },
      clientRequestId: `req-seed-base-${tag}`,
    }))).json() as ChatResponse;
    const pinned = graded.decision.context.currentObject;
    expect(pinned).toMatchObject({ type: 'essay', id: first.essayId });

    generate.mockResolvedValue({ demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] });
    const followUp = await (await chatRoute(post('/api/chat', {
      content: '作者意图怎么写？',
      conversationId: graded.conversationId,
      contextObject: { type: 'essay', id: second.essayId },
      clientRequestId: `req-seed-follow-${tag}`,
    }))).json() as ChatResponse;
    expect(followUp.decision.context.currentObject).toEqual(pinned);
  });
});
