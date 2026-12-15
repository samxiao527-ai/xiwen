import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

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

import { DELETE as deleteMemoryRoute, PATCH as patchMemoryRoute } from '@/app/api/memories/[id]/route';
import { POST as clearMemoriesRoute } from '@/app/api/memories/clear/route';
import { GET as listMemoriesRoute, POST as upsertMemoryRoute } from '@/app/api/memories/route';
import {
  createAnalyticMemory,
  invalidateMemoriesForEssay,
  listMemories,
  tryListMemories,
} from '@/lib/memory/service';

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const patch = (path: string, body: unknown) => new Request(`http://localhost${path}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const asOwner = (id: string) => ({ params: Promise.resolve({ id }) });
const bodyOf = async (response: Response) => response.json();

describe.skipIf(!enabled)('长期学习记忆仓库与 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `memory-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `memory-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    authState.userId = userId;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('新增并读取显式记忆，重复提交是更新而不是重复创建', async () => {
    const created = await upsertMemoryRoute(post('/api/memories', { category: 'preference', content: '默认 SL' }));
    expect(created.status).toBe(201);
    const createdBody = await bodyOf(created);
    expect(createdBody.created).toBe(true);
    expect(createdBody.memory).toMatchObject({ userId, kind: 'explicit', category: 'preference', status: 'active' });

    const updated = await upsertMemoryRoute(post('/api/memories', { category: 'preference', content: '改选 HL' }));
    expect(updated.status).toBe(200);
    const updatedBody = await bodyOf(updated);
    expect(updatedBody.created).toBe(false);
    expect(updatedBody.memory.id).toBe(createdBody.memory.id);
    expect(updatedBody.memory.content).toBe('改选 HL');

    const listed = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories')));
    expect(listed.memories).toHaveLength(1);
    expect(listed.memories[0].content).toBe('改选 HL');

    authState.userId = otherUserId;
    const foreign = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories')));
    expect(foreign.memories).toEqual([]);
    authState.userId = userId;
  });

  it('修改记忆并校验乐观并发冲突与他人归属', async () => {
    const { memory } = await bodyOf(await upsertMemoryRoute(post('/api/memories', { category: 'learning_track', content: '冲刺 7 分' })));
    const patched = await patchMemoryRoute(patch(`/api/memories/${memory.id}`, {
      content: '稳定在 6 分', expectedUpdatedAt: memory.updatedAt,
    }), asOwner(memory.id));
    expect(patched.status).toBe(200);
    const patchedBody = await bodyOf(patched);
    expect(patchedBody.memory.content).toBe('稳定在 6 分');
    expect(patchedBody.memory.updatedAt).not.toBe(memory.updatedAt);

    const conflict = await patchMemoryRoute(patch(`/api/memories/${memory.id}`, {
      content: '过期快照', expectedUpdatedAt: memory.updatedAt,
    }), asOwner(memory.id));
    expect(conflict.status).toBe(409);

    authState.userId = otherUserId;
    const foreignPatch = await patchMemoryRoute(patch(`/api/memories/${memory.id}`, { content: '越权' }), asOwner(memory.id));
    expect(foreignPatch.status).toBe(404);
    const foreignDelete = await deleteMemoryRoute(post(`/api/memories/${memory.id}`), asOwner(memory.id));
    expect(foreignDelete.status).toBe(404);
    authState.userId = userId;

    const invalid = await patchMemoryRoute(patch(`/api/memories/${memory.id}`, { content: '' }), asOwner(memory.id));
    expect(invalid.status).toBe(400);
  });

  it('逐条删除记忆及其来源，但不删除作文与报告', async () => {
    const { data: essay } = await admin.from('essays').insert({
      user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '记忆来源作文',
    }).select().single();
    const { data: revision } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: userId, revision_number: 1, input: { content: '正文' },
    }).select().single();
    const { data: report } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: userId, status: 'complete', total_score: 15, max_score: 20,
      guide_version: 'language-literature-2021', report: { responses: [] },
    }).select().single();

    const analytic = await createAnalyticMemory(userId, {
      category: 'writing_trait', content: '论据单薄',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
      sources: [{ essayId: essay!.id, revisionId: revision!.id }],
    });
    expect(analytic).toMatchObject({ kind: 'analytic', status: 'active' });
    expect(analytic.sources[0]).toMatchObject({ essayId: essay!.id, revisionId: revision!.id });

    const removed = await deleteMemoryRoute(post(`/api/memories/${analytic.id}`), asOwner(analytic.id));
    expect(removed.status).toBe(200);
    const { data: memoryRow } = await admin.from('learning_memories').select('id').eq('id', analytic.id);
    expect(memoryRow).toEqual([]);
    const { data: sourceRows } = await admin.from('memory_sources').select('id').eq('memory_id', analytic.id);
    expect(sourceRows).toEqual([]);

    for (const [table, id] of [['essays', essay!.id], ['essay_revisions', revision!.id], ['reports', report!.id]] as const) {
      const { data, error } = await admin.from(table).select('id').eq('id', id);
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
    }
  });

  it('分析记忆必须含来源与时间范围，来源作文必须属于本人', async () => {
    await expect(createAnalyticMemory(userId, {
      category: 'writing_trait', content: '无来源', sources: [],
    })).rejects.toBeInstanceOf(Error);
    await expect(createAnalyticMemory(userId, {
      category: 'writing_trait', content: '无范围', sources: [{ essayId: crypto.randomUUID() }],
    })).rejects.toBeInstanceOf(Error);
    const { data: foreignEssay } = await admin.from('essays').insert({
      user_id: otherUserId, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '他人作文',
    }).select().single();
    await expect(createAnalyticMemory(userId, {
      category: 'writing_trait', content: '越权来源',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
      sources: [{ essayId: foreignEssay!.id }],
    })).rejects.toThrow('来源作文不存在或无权访问');
  });

  it('删除作文来源使分析记忆失效，显式记忆保留且跨对话读取一致', async () => {
    const { data: essay } = await admin.from('essays').insert({
      user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '失效来源',
    }).select().single();
    const analytic = await createAnalyticMemory(userId, {
      category: 'writing_trait', content: '跑题倾向',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
      sources: [{ essayId: essay!.id }],
    });
    const { memory: explicit } = await bodyOf(await upsertMemoryRoute(post('/api/memories', {
      category: 'preference', content: '喜欢先列提纲',
    })));

    const { invalidated } = await invalidateMemoriesForEssay(userId, essay!.id);
    expect(invalidated).toBe(1);
    const all = await listMemories(userId, { includeInvalid: true });
    const byId = new Map(all.map((memory) => [memory.id, memory]));
    expect(byId.get(analytic.id)).toMatchObject({ status: 'invalid' });
    expect(byId.get(explicit.id)).toMatchObject({ status: 'active' });

    const activeConversation = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories')));
    const activeIds = activeConversation.memories.map((memory: { id: string }) => memory.id);
    expect(activeIds).toContain(explicit.id);
    expect(activeIds).not.toContain(analytic.id);
    const anotherConversation = await listMemoriesRoute(new Request('http://localhost/api/memories'));
    expect((await bodyOf(anotherConversation)).memories).toHaveLength(activeIds.length);

    const { error: deleteError } = await admin.from('essays').delete().eq('id', essay!.id);
    expect(deleteError).toBeNull();
    const afterDelete = await listMemories(userId, { includeInvalid: true });
    expect(afterDelete.find((memory) => memory.id === analytic.id)).toMatchObject({ status: 'invalid' });
  });

  it('记忆降级读取不阻塞调用方', async () => {
    const degraded = await tryListMemories(userId);
    expect(degraded.warning).toBeNull();
    expect(degraded.memories.length).toBeGreaterThan(0);
    const { warning } = await tryListMemories('00000000-0000-0000-0000-000000000000');
    expect(warning).toBeNull();
  });

  it('全部清除必须显式确认范围', async () => {
    await upsertMemoryRoute(post('/api/memories', { category: 'preference', content: '待清除 A' }));
    await upsertMemoryRoute(post('/api/memories', { category: 'learning_track', content: '待清除 B' }));
    const { data: essay } = await admin.from('essays').insert({
      user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '清除范围',
    }).select().single();
    await createAnalyticMemory(userId, {
      category: 'writing_trait', content: '待清除 C',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
      sources: [{ essayId: essay!.id }],
    });

    const missingConfirm = await clearMemoriesRoute(post('/api/memories/clear', { scope: 'all' }));
    expect(missingConfirm.status).toBe(400);
    const falseConfirm = await bodyOf(await clearMemoriesRoute(post('/api/memories/clear', { scope: 'all', confirm: false })));
    expect(falseConfirm.error).toContain('确认');
    const missingScope = await clearMemoriesRoute(post('/api/memories/clear', { confirm: true }));
    expect(missingScope.status).toBe(400);

    const scoped = await bodyOf(await clearMemoriesRoute(post('/api/memories/clear', { scope: 'explicit', confirm: true })));
    expect(scoped).toMatchObject({ cleared: 2, scope: 'explicit' });
    const remaining = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories')));
    expect(remaining.memories).toHaveLength(1);
    expect(remaining.memories[0].kind).toBe('analytic');

    const withInvalid = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories?includeInvalid=1')));
    expect(withInvalid.memories).toHaveLength(2);
    expect(withInvalid.memories.every((memory: { userId: string }) => memory.userId === userId)).toBe(true);

    const everything = await bodyOf(await clearMemoriesRoute(post('/api/memories/clear', { scope: 'all', confirm: true })));
    expect(everything.cleared).toBe(2);
    const empty = await bodyOf(await listMemoriesRoute(new Request('http://localhost/api/memories?includeInvalid=1')));
    expect(empty.memories).toEqual([]);
  });

  it('未登录请求被拒绝', async () => {
    authState.userId = '';
    const listResponse = await listMemoriesRoute(new Request('http://localhost/api/memories'));
    expect(listResponse.status).toBe(401);
    const createResponse = await upsertMemoryRoute(post('/api/memories', { category: 'preference', content: 'x' }));
    expect(createResponse.status).toBe(401);
    const clearResponse = await clearMemoriesRoute(post('/api/memories/clear', { scope: 'all', confirm: true }));
    expect(clearResponse.status).toBe(401);
    authState.userId = userId;
  });
});
