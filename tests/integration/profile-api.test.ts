import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const { authState } = vi.hoisted(() => ({ authState: { userId: '' as string } }));
vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => (authState.userId
      ? Promise.resolve({ id: authState.userId, email: 'student@example.test' })
      : Promise.reject(new UnauthorizedError())),
  };
});

import { GET as listDraftsRoute, POST as saveDraftRoute } from '@/app/api/drafts/route';
import { DELETE as deleteEssayRoute } from '@/app/api/essays/[id]/route';
import { DELETE as clearProfileRoute } from '@/app/api/profile/route';

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const del = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'DELETE',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const asEssay = (id: string) => ({ params: Promise.resolve({ id }) });

const draftBody = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '私人草稿正文'.repeat(10),
};

const insertEssay = async (ownerId: string, overrides: Record<string, unknown> = {}) => {
  const { data, error } = await admin.from('essays').insert({
    user_id: ownerId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '测试作文', ...overrides,
  }).select('id').single();
  if (error) throw error;
  return data!.id as string;
};

const insertRevision = async (ownerId: string, essayId: string, revisionNumber: number, origin = 'submitted') => {
  const { data, error } = await admin.from('essay_revisions').insert({
    essay_id: essayId, user_id: ownerId, revision_number: revisionNumber, input: { content: '正文' }, origin,
  }).select('id').single();
  if (error) throw error;
  return data!.id as string;
};

const insertReport = async (ownerId: string, revisionId: string) => {
  const { data, error } = await admin.from('reports').insert({
    revision_id: revisionId, user_id: ownerId, status: 'complete', total_score: 15, max_score: 30,
    guide_version: 'language-literature-2021', report: { responses: [] },
  }).select('id').single();
  if (error) throw error;
  return data!.id as string;
};

const insertMemory = async (ownerId: string, kind: string, content: string) => {
  const { data, error } = await admin.from('learning_memories').insert({
    user_id: ownerId, kind, category: 'writing_trait', content, status: 'active',
  }).select('id').single();
  if (error) throw error;
  return data!.id as string;
};

describe.skipIf(!enabled)('私人草稿与学习档案 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `profile-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `profile-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('未登录时草稿、删作文、清档案一律 401', async () => {
    authState.userId = '';
    const drafts = await saveDraftRoute(post('/api/drafts', draftBody));
    expect(drafts.status).toBe(401);
    const essay = await deleteEssayRoute(del('/api/essays/00000000-0000-0000-0000-000000000000'), asEssay('00000000-0000-0000-0000-000000000000'));
    expect(essay.status).toBe(401);
    const profile = await clearProfileRoute(del('/api/profile', { confirmation: 'DELETE' }));
    expect(profile.status).toBe(401);
    authState.userId = userId;
  });

  it('显式保存私人草稿只存稿件并标记 saved_draft，不生成报告', async () => {
    const response = await saveDraftRoute(post('/api/drafts', draftBody));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.essayId).toBeTruthy();
    expect(body.revisionId).toBeTruthy();
    expect(body.reportId).toBeUndefined();
    const { data: essay } = await admin.from('essays').select('*').eq('id', body.essayId).single();
    expect(essay).toMatchObject({ user_id: userId, level: 'SL', assessment_type: 'paper2' });
    const { data: revision } = await admin.from('essay_revisions').select('origin, revision_number').eq('id', body.revisionId).single();
    expect(revision).toMatchObject({ origin: 'saved_draft', revision_number: 1 });
    const { data: reports } = await admin.from('reports').select('id').eq('revision_id', body.revisionId);
    expect(reports).toEqual([]);
  });

  it('草稿输入不合法时返回 400 且不写任何数据', async () => {
    const response = await saveDraftRoute(post('/api/drafts', { ...draftBody, content: '短' }));
    expect(response.status).toBe(400);
    const { count } = await admin.from('essays').select('id', { count: 'exact', head: true }).eq('user_id', userId);
    expect(count).toBe(1);
  });

  it('可向自己的既有作文追加 saved_draft 修订；卷别级别不符或他人作文被拒绝', async () => {
    const essayId = await insertEssay(userId);
    await insertRevision(userId, essayId, 1, 'submitted');

    const appended = await saveDraftRoute(post('/api/drafts', { ...draftBody, essayId }));
    expect(appended.status).toBe(200);
    const appendedBody = await appended.json();
    expect(appendedBody.essayId).toBe(essayId);
    const { data: revision } = await admin.from('essay_revisions').select('origin, revision_number').eq('id', appendedBody.revisionId).single();
    expect(revision).toMatchObject({ origin: 'saved_draft', revision_number: 2 });
    const { data: reports } = await admin.from('reports').select('id').eq('revision_id', appendedBody.revisionId);
    expect(reports).toEqual([]);

    const mismatched = await saveDraftRoute(post('/api/drafts', {
      ...draftBody, essayId, assessmentType: 'paper1',
      responses: [{ sourceText: '被分析原文'.repeat(10), guidingQuestion: '视觉元素如何建构意义？', content: '分析正文'.repeat(30) }],
    }));
    expect(mismatched.status).toBe(400);
    expect((await mismatched.json()).error).toContain('卷别或级别');

    const otherEssayId = await insertEssay(otherUserId);
    const foreign = await saveDraftRoute(post('/api/drafts', { ...draftBody, essayId: otherEssayId }));
    expect(foreign.status).toBe(404);
    const { data: otherRevisions } = await admin.from('essay_revisions').select('id').eq('essay_id', otherEssayId);
    expect(otherRevisions).toEqual([]);
  });

  it('草稿清单只列出含 saved_draft 修订的作文并标记来源', async () => {
    const submittedOnlyId = await insertEssay(userId, { title: '仅提交' });
    await insertRevision(userId, submittedOnlyId, 1, 'submitted');

    const listed = await listDraftsRoute();
    expect(listed.status).toBe(200);
    const { drafts } = await listed.json();
    const listedIds = drafts.map((draft: { essayId: string }) => draft.essayId);
    expect(listedIds).not.toContain(submittedOnlyId);
    const withDraft = drafts.find((draft: { essayId: string }) => draft.essayId !== submittedOnlyId);
    expect(withDraft).toMatchObject({ assessmentType: 'paper2', level: 'SL' });
    expect(withDraft.revisions.length).toBeGreaterThanOrEqual(1);
    expect(withDraft.revisions.every((revision: { origin: string }) => revision.origin === 'saved_draft')).toBe(true);
  });

  it('删除指定作文只级联其稿件与报告，来源分析记忆失效、明确记忆保留', async () => {
    const essayId = await insertEssay(userId, { title: '将被删除' });
    const revisionId = await insertRevision(userId, essayId, 1, 'submitted');
    await insertReport(userId, revisionId);
    const otherEssayId = await insertEssay(userId, { title: '保留' });
    await insertRevision(userId, otherEssayId, 1, 'submitted');

    const analysisMemoryId = await insertMemory(userId, 'analytic', '论据薄弱');
    const explicitMemoryId = await insertMemory(userId, 'explicit', '老师要求议论文');
    const { error: sourceError } = await admin.from('memory_sources').insert([
      { memory_id: analysisMemoryId, user_id: userId, essay_id: essayId },
      { memory_id: explicitMemoryId, user_id: userId, essay_id: essayId },
    ]);
    expect(sourceError).toBeNull();

    const response = await deleteEssayRoute(del(`/api/essays/${essayId}`), asEssay(essayId));
    expect(response.status).toBe(200);

    const { data: essay } = await admin.from('essays').select('id').eq('id', essayId);
    expect(essay).toEqual([]);
    const { data: revisions } = await admin.from('essay_revisions').select('id').eq('essay_id', essayId);
    expect(revisions).toEqual([]);
    const { data: reports } = await admin.from('reports').select('id').eq('revision_id', revisionId);
    expect(reports).toEqual([]);
    const { data: memories } = await admin.from('learning_memories').select('id, status').in('id', [analysisMemoryId, explicitMemoryId]);
    const statusById = new Map(memories!.map((row) => [row.id, row.status]));
    expect(statusById.get(analysisMemoryId)).toBe('invalid');
    expect(statusById.get(explicitMemoryId)).toBe('active');
    const { data: keptEssay } = await admin.from('essays').select('id').eq('id', otherEssayId);
    expect(keptEssay).toHaveLength(1);
  });

  it('不能删除他人作文，返回 404 且数据完好', async () => {
    const essayId = await insertEssay(otherUserId, { title: '他人作文' });
    await insertRevision(otherUserId, essayId, 1, 'submitted');
    const response = await deleteEssayRoute(del(`/api/essays/${essayId}`), asEssay(essayId));
    expect(response.status).toBe(404);
    const { data: essay } = await admin.from('essays').select('id').eq('id', essayId);
    expect(essay).toHaveLength(1);
  });

  it('清除学习档案必须再次确认，缺确认或确认串不对时拒绝且不动数据', async () => {
    const essayId = await insertEssay(userId, { title: '清档确认' });
    await insertRevision(userId, essayId, 1, 'submitted');

    const missing = await clearProfileRoute(del('/api/profile'));
    expect(missing.status).toBe(400);
    const wrong = await clearProfileRoute(del('/api/profile', { confirmation: '确认' }));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toContain('DELETE');

    const { data: essays } = await admin.from('essays').select('id').eq('user_id', userId);
    expect(essays!.length).toBeGreaterThanOrEqual(1);
  });

  it('确认后清除本人全部学习档案，且他人账号 ID 不能改变清除对象', async () => {
    const essayId = await insertEssay(userId, { title: '将被清除' });
    const revisionId = await insertRevision(userId, essayId, 1, 'submitted');
    await insertReport(userId, revisionId);
    await insertMemory(userId, 'explicit', '偏好短句');
    const otherEssayId = await insertEssay(otherUserId, { title: '他人保留' });
    const otherRevisionId = await insertRevision(otherUserId, otherEssayId, 1, 'submitted');
    await insertReport(otherUserId, otherRevisionId);
    await insertMemory(otherUserId, 'explicit', '他人记忆');
    const otherCounts: Record<string, number> = {};
    for (const table of ['essays', 'essay_revisions', 'reports', 'learning_memories']) {
      const { count } = await admin.from(table).select('id', { count: 'exact', head: true }).eq('user_id', otherUserId);
      otherCounts[table] = count ?? 0;
    }

    const response = await clearProfileRoute(del('/api/profile', { confirmation: 'DELETE', userId: otherUserId }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.deleted.essays).toBeGreaterThanOrEqual(1);
    expect(body.deleted.memories).toBeGreaterThanOrEqual(1);

    for (const table of ['essays', 'essay_revisions', 'reports', 'learning_memories', 'memory_sources']) {
      const { data } = await admin.from(table).select('*').eq('user_id', userId);
      expect(data).toEqual([]);
    }
    for (const table of Object.keys(otherCounts)) {
      const { count } = await admin.from(table).select('id', { count: 'exact', head: true }).eq('user_id', otherUserId);
      expect(count).toBe(otherCounts[table]);
    }
    const { data: otherKeptEssay } = await admin.from('essays').select('id').eq('id', otherEssayId);
    expect(otherKeptEssay).toHaveLength(1);
  });
});
