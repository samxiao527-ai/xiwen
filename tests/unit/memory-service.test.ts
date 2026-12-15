import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AnalyticMemoryInput, ExplicitMemoryInput, Memory, MemoryClearScope, MemorySource } from '@/lib/memory/schema';
import {
  createDbMemoryStore,
  MemoryConflictError,
  MemoryNotFoundError,
  type ListMemoryFilters,
  type MemoryStore,
} from '@/lib/memory/store';
import {
  clearMemories,
  createAnalyticMemory,
  deleteMemory,
  invalidateMemoriesForEssay,
  listMemories,
  tryListMemories,
  tryUpsertExplicitMemory,
  updateMemory,
  upsertExplicitMemory,
} from '@/lib/memory/service';

interface FakeMemoryRow {
  id: string;
  userId: string;
  kind: Memory['kind'];
  category: Memory['category'];
  content: string;
  status: Memory['status'];
  validFrom: string | null;
  validTo: string | null;
  sourceTaskId: string | null;
  createdAt: string;
  updatedAt: string;
}

function createFakeMemoryStore(): MemoryStore & { seedEssay(essayId: string, userId: string): void } {
  const rows = new Map<string, FakeMemoryRow>();
  const sources = new Map<string, MemorySource>();
  const essayOwners = new Map<string, string>();
  let clock = 0;
  let rowId = 0;
  let sourceId = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++clock)).toISOString();
  const withSources = (row: FakeMemoryRow): Memory => ({
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    category: row.category,
    content: row.content,
    status: row.status,
    validFrom: row.validFrom,
    validTo: row.validTo,
    sourceTaskId: row.sourceTaskId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sources: [...sources.values()].filter((source) => source.memoryId === row.id),
  });
  return {
    async listMemories(userId: string, filters?: ListMemoryFilters): Promise<Memory[]> {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .filter((row) => !filters?.kind || row.kind === filters.kind)
        .filter((row) => filters?.includeInvalid || row.status === 'active')
        .map(withSources);
    },
    async findActiveByCategory(userId: string, category: Memory['category']): Promise<Memory | null> {
      const row = [...rows.values()].find(
        (item) => item.userId === userId && item.category === category && item.kind === 'explicit' && item.status === 'active',
      );
      return row ? withSources(row) : null;
    },
    async findAnalyticBySourceTask(userId: string, sourceTaskId: string): Promise<Memory | null> {
      const row = [...rows.values()].find(
        (item) => item.userId === userId && item.sourceTaskId === sourceTaskId && item.kind === 'analytic',
      );
      return row ? withSources(row) : null;
    },
    async getOwnedMemory(memoryId: string, userId: string): Promise<Memory | null> {
      const row = rows.get(memoryId);
      return row && row.userId === userId ? withSources(row) : null;
    },
    async insertMemory(args: {
      userId: string;
      kind: Memory['kind'];
      category: Memory['category'];
      content: string;
      validFrom?: string | null;
      validTo?: string | null;
      sourceTaskId?: string | null;
    }): Promise<Memory> {
      const now = stamp();
      const row: FakeMemoryRow = {
        id: `memory-${++rowId}`, userId: args.userId, kind: args.kind, category: args.category,
        content: args.content, status: 'active', validFrom: args.validFrom ?? null, validTo: args.validTo ?? null,
        sourceTaskId: args.sourceTaskId ?? null, createdAt: now, updatedAt: now,
      };
      rows.set(row.id, row);
      return withSources(row);
    },
    async updateMemory(
      memoryId: string,
      userId: string,
      patch: {
        category?: Memory['category'];
        content?: string;
        status?: Memory['status'];
        validFrom?: string | null;
        validTo?: string | null;
      },
      expectedUpdatedAt?: string,
    ): Promise<Memory> {
      const row = rows.get(memoryId);
      if (!row || row.userId !== userId) throw new MemoryNotFoundError();
      if (expectedUpdatedAt !== undefined && row.updatedAt !== expectedUpdatedAt) throw new MemoryConflictError();
      Object.assign(row, patch, { updatedAt: stamp() });
      return withSources(row);
    },
    async deleteMemory(memoryId: string, userId: string): Promise<void> {
      const row = rows.get(memoryId);
      if (!row || row.userId !== userId) throw new MemoryNotFoundError();
      rows.delete(memoryId);
      for (const [id, source] of sources) if (source.memoryId === memoryId) sources.delete(id);
    },
    async clearMemories(userId: string, scope: MemoryClearScope): Promise<number> {
      let cleared = 0;
      for (const [id, row] of rows) {
        if (row.userId !== userId) continue;
        if (scope !== 'all' && row.kind !== scope) continue;
        rows.delete(id);
        cleared += 1;
      }
      return cleared;
    },
    async replaceSources(
      memoryId: string,
      userId: string,
      next: { essayId: string; revisionId?: string | null }[],
    ): Promise<MemorySource[]> {
      const row = rows.get(memoryId);
      if (!row || row.userId !== userId) throw new MemoryNotFoundError();
      for (const [id, source] of sources) if (source.memoryId === memoryId) sources.delete(id);
      const created = next.map((source) => ({
        id: `source-${++sourceId}`, memoryId, userId, essayId: source.essayId,
        revisionId: source.revisionId ?? null, createdAt: stamp(),
      }));
      for (const source of created) sources.set(source.id, source);
      return created;
    },
    async countOwnedEssays(userId: string, essayIds: string[]): Promise<number> {
      return new Set(essayIds.filter((essayId) => essayOwners.get(essayId) === userId)).size;
    },
    async invalidateAnalyticForEssay(userId: string, essayId: string): Promise<number> {
      let invalidated = 0;
      const affected = new Set<string>();
      for (const source of sources.values()) {
        if (source.essayId === essayId && source.userId === userId) affected.add(source.memoryId);
      }
      for (const memoryId of affected) {
        const row = rows.get(memoryId);
        if (row && row.kind === 'analytic' && row.status === 'active') {
          row.status = 'invalid';
          row.updatedAt = stamp();
          invalidated += 1;
        }
      }
      for (const [id, source] of sources) if (source.essayId === essayId && source.userId === userId) sources.delete(id);
      return invalidated;
    },
    seedEssay(essayId: string, userId: string) {
      essayOwners.set(essayId, userId);
    },
  } as MemoryStore & { seedEssay(essayId: string, userId: string): void };
}

type FakeStore = ReturnType<typeof createFakeMemoryStore>;

const depsOf = (store: MemoryStore) => ({ store });

const preference: ExplicitMemoryInput = { category: 'preference', content: '默认选择 SL 级别' };
const ESSAY_ONE = '11111111-2222-4111-8111-111111111111';
const ESSAY_TWO = '22222222-2222-4222-8222-222222222222';

describe('长期学习记忆服务', () => {
  it('新增并读取显式记忆', async () => {
    const store = createFakeMemoryStore();
    const { memory, created } = await upsertExplicitMemory('user-1', preference, depsOf(store));
    expect(created).toBe(true);
    expect(memory).toMatchObject({ userId: 'user-1', kind: 'explicit', category: 'preference', status: 'active' });
    const memories = await listMemories('user-1', undefined, depsOf(store));
    expect(memories).toHaveLength(1);
    expect(memories[0]!.id).toBe(memory.id);
  });

  it('同一类别重复新增是冲突更新而不是重复创建', async () => {
    const store = createFakeMemoryStore();
    const first = await upsertExplicitMemory('user-1', preference, depsOf(store));
    const second = await upsertExplicitMemory('user-1', { category: 'preference', content: '改选 HL 级别' }, depsOf(store));
    expect(second.created).toBe(false);
    expect(second.memory.id).toBe(first.memory.id);
    const memories = await listMemories('user-1', undefined, depsOf(store));
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({ content: '改选 HL 级别' });
  });

  it('并发写入同一类别只保留一条记忆', async () => {
    const store = createFakeMemoryStore();
    await Promise.all([
      upsertExplicitMemory('user-1', preference, depsOf(store)),
      upsertExplicitMemory('user-1', { category: 'preference', content: '并发更新' }, depsOf(store)),
    ]);
    const memories = await listMemories('user-1', undefined, depsOf(store));
    expect(memories).toHaveLength(1);
  });

  it('修改记忆内容、状态与有效范围', async () => {
    const store = createFakeMemoryStore();
    const { memory } = await upsertExplicitMemory('user-1', preference, depsOf(store));
    const updated = await updateMemory('user-1', memory.id, {
      content: '只想练 Paper 2',
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: '2026-06-01T00:00:00.000Z',
    }, undefined, depsOf(store));
    expect(updated).toMatchObject({
      content: '只想练 Paper 2', status: 'active',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-06-01T00:00:00.000Z',
    });
    const reverted = await updateMemory('user-1', memory.id, { status: 'invalid' }, undefined, depsOf(store));
    expect(reverted.status).toBe('invalid');
    expect(await listMemories('user-1', undefined, depsOf(store))).toHaveLength(0);
    expect((await listMemories('user-1', { includeInvalid: true }, depsOf(store)))[0]).toMatchObject({ status: 'invalid' });
  });

  it('携带过期 updatedAt 的修改返回冲突错误', async () => {
    const store = createFakeMemoryStore();
    const { memory } = await upsertExplicitMemory('user-1', preference, depsOf(store));
    await updateMemory('user-1', memory.id, { content: '另一会话的更新' }, undefined, depsOf(store));
    await expect(
      updateMemory('user-1', memory.id, { content: '基于过期快照的更新' }, { expectedUpdatedAt: memory.updatedAt }, depsOf(store)),
    ).rejects.toBeInstanceOf(MemoryConflictError);
  });

  it('不能新增空内容或无效范围的显式记忆', async () => {
    const store = createFakeMemoryStore();
    await expect(upsertExplicitMemory('user-1', { category: 'preference', content: '  ' }, depsOf(store)))
      .rejects.toBeInstanceOf(z.ZodError);
    await expect(upsertExplicitMemory('user-1', {
      category: 'preference', content: '范围倒置',
      validFrom: '2026-06-01T00:00:00.000Z', validTo: '2026-01-01T00:00:00.000Z',
    }, depsOf(store))).rejects.toBeInstanceOf(z.ZodError);
  });

  it('修改和删除他人记忆返回不存在', async () => {
    const store = createFakeMemoryStore();
    const { memory } = await upsertExplicitMemory('user-1', preference, depsOf(store));
    await expect(updateMemory('user-2', memory.id, { content: '越权' }, undefined, depsOf(store)))
      .rejects.toBeInstanceOf(MemoryNotFoundError);
    await expect(deleteMemory('user-2', memory.id, depsOf(store))).rejects.toBeInstanceOf(MemoryNotFoundError);
    expect(await listMemories('user-2', undefined, depsOf(store))).toHaveLength(0);
  });

  it('逐条删除记忆连同其来源，但不触碰作文与报告', async () => {
    const store = createFakeMemoryStore() as FakeStore;
    store.seedEssay(ESSAY_ONE, 'user-1');
    const analytic = await createAnalyticMemory('user-1', {
      category: 'writing_trait', content: '论据常流于概括',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-03-01T00:00:00.000Z',
      sources: [{ essayId: ESSAY_ONE }],
    }, depsOf(store));
    await deleteMemory('user-1', analytic.id, depsOf(store));
    expect(await listMemories('user-1', { includeInvalid: true }, depsOf(store))).toHaveLength(0);
    expect(await store.listMemories('user-1', { includeInvalid: true })).toHaveLength(0);
  });

  it('全部清除必须显式指定范围', async () => {
    const store = createFakeMemoryStore();
    await upsertExplicitMemory('user-1', { category: 'preference', content: '偏好 A' }, depsOf(store));
    await upsertExplicitMemory('user-1', { category: 'learning_track', content: '目标 B' }, depsOf(store));
    await expect(clearMemories('user-1', { scope: 'everything' as never, confirm: true }, depsOf(store))).rejects.toBeInstanceOf(z.ZodError);
    const partial = await clearMemories('user-1', { scope: 'explicit', confirm: true }, depsOf(store));
    expect(partial).toEqual({ cleared: 2, scope: 'explicit' });
    const rest = await clearMemories('user-1', { scope: 'all', confirm: true }, depsOf(store));
    expect(rest.cleared).toBe(0);
  });

  it('跨对话读取：列表与用户绑定而不与单次对话绑定', async () => {
    const store = createFakeMemoryStore();
    await upsertExplicitMemory('user-1', preference, depsOf(store));
    const firstConversation = await listMemories('user-1', undefined, depsOf(store));
    const secondConversation = await listMemories('user-1', { kind: 'explicit' }, depsOf(store));
    expect(firstConversation).toHaveLength(1);
    expect(secondConversation.map((memory) => memory.id)).toEqual(firstConversation.map((memory) => memory.id));
  });

  it('分析记忆必须含来源、时间范围和状态', async () => {
    const store = createFakeMemoryStore() as FakeStore;
    store.seedEssay(ESSAY_ONE, 'user-1');
    const base = {
      category: 'writing_trait' as const, content: '结构松散',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
    };
    await expect(createAnalyticMemory('user-1', { ...base, sources: [] }, depsOf(store))).rejects.toBeInstanceOf(z.ZodError);
    await expect(createAnalyticMemory('user-1', {
      category: 'writing_trait', content: '缺时间范围', sources: [{ essayId: ESSAY_ONE }],
    } as AnalyticMemoryInput, depsOf(store))).rejects.toBeInstanceOf(z.ZodError);
    await expect(createAnalyticMemory('user-1', { ...base, sources: [{ essayId: ESSAY_TWO }] }, depsOf(store)))
      .rejects.toThrow('来源作文不存在或无权访问');
    const memory = await createAnalyticMemory('user-1', { ...base, sources: [{ essayId: ESSAY_ONE }] }, depsOf(store));
    expect(memory).toMatchObject({ kind: 'analytic', status: 'active' });
    expect(memory.sources).toHaveLength(1);
    expect(memory.sources[0]).toMatchObject({ essayId: ESSAY_ONE, userId: 'user-1' });
  });

  it('同一分析任务来源键只写入一条分析记忆', async () => {
    const store = createFakeMemoryStore() as FakeStore;
    store.seedEssay(ESSAY_ONE, 'user-1');
    const input = {
      category: 'learning_track' as const,
      content: '跨作文结论一',
      validFrom: '2026-11-01T00:00:00.000Z',
      validTo: '2026-11-17T00:00:00.000Z',
      sources: [{ essayId: ESSAY_ONE }],
      sourceTaskId: '3f8a2d1c-1111-4222-8333-944455556666',
    };
    const first = await createAnalyticMemory('user-1', input, depsOf(store));
    expect(first.sourceTaskId).toBe(input.sourceTaskId);
    const second = await createAnalyticMemory('user-1', { ...input, content: '跨作文结论二' }, depsOf(store));
    expect(second.id).toBe(first.id);
    const memories = await listMemories('user-1', { kind: 'analytic' }, depsOf(store));
    expect(memories).toHaveLength(1);
    expect(memories[0].content).toBe('跨作文结论一');
  });

  it('删除作文后只使其来源的分析记忆失效，显式记忆保留', async () => {
    const store = createFakeMemoryStore() as FakeStore;
    store.seedEssay(ESSAY_ONE, 'user-1');
    const analytic = await createAnalyticMemory('user-1', {
      category: 'writing_trait', content: '论据薄弱',
      validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-02-01T00:00:00.000Z',
      sources: [{ essayId: ESSAY_ONE }],
    }, depsOf(store));
    const explicit = await upsertExplicitMemory('user-1', preference, depsOf(store));
    const { invalidated } = await invalidateMemoriesForEssay('user-1', ESSAY_ONE, depsOf(store));
    expect(invalidated).toBe(1);
    const all = await listMemories('user-1', { includeInvalid: true }, depsOf(store));
    const byId = new Map(all.map((memory) => [memory.id, memory]));
    expect(byId.get(analytic.id)).toMatchObject({ status: 'invalid', sources: [] });
    expect(byId.get(explicit.memory.id)).toMatchObject({ status: 'active' });
    expect(await invalidateMemoriesForEssay('user-1', ESSAY_ONE, depsOf(store))).toEqual({ invalidated: 0 });
  });

  it('记忆不可用时读取降级为结构化警告且不抛出', async () => {
    const store = createFakeMemoryStore();
    const failing = {
      ...store,
      listMemories: async () => { throw new Error('数据库连接失败'); },
    } satisfies MemoryStore;
    const result = await tryListMemories('user-1', undefined, depsOf(failing));
    expect(result.memories).toEqual([]);
    expect(result.warning).toMatchObject({ code: 'memory_unavailable', operation: 'list_memories' });
    const saved = await tryUpsertExplicitMemory('user-1', preference, {
      store: {
        ...store,
        findActiveByCategory: async () => { throw new Error('数据库连接失败'); },
      } satisfies MemoryStore,
    });
    expect(saved.memory).toBeNull();
    expect(saved.warning).toMatchObject({ code: 'memory_unavailable', operation: 'save_explicit_memory' });
  });

  it('降级警告保持用户可读的稳定结构', async () => {
    const store = createFakeMemoryStore();
    const failing = { ...store, listMemories: async () => { throw new Error('任意底层错误'); } } satisfies MemoryStore;
    const { warning } = await tryListMemories('user-1', undefined, depsOf(failing));
    expect(warning).not.toBeNull();
    expect(Object.keys(warning!).sort()).toEqual(['code', 'message', 'operation']);
    expect(typeof warning!.message).toBe('string');
    expect(warning!.message.length).toBeGreaterThan(0);
  });

  it('数据库记忆仓库可创建（集成用默认依赖）', () => {
    expect(typeof createDbMemoryStore).toBe('function');
  });
});
