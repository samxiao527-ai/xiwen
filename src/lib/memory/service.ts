import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  parseAnalyticMemoryInput,
  parseClearMemoriesInput,
  parseExplicitMemoryInput,
  parseUpdateMemoryInput,
  type Memory,
  type MemoryClearScope,
  type MemoryWarning,
} from './schema';
import {
  createDbMemoryStore,
  MemoryNotFoundError,
  type ListMemoryFilters,
  type MemoryStore,
} from './store';

export { MemoryConflictError, MemoryNotFoundError } from './store';

export interface MemoryDependencies {
  store: MemoryStore;
}

function defaultDependencies(): MemoryDependencies {
  return { store: createDbMemoryStore(createSupabaseAdminClient()) };
}

// 显式记忆按（用户, 类别）自然键 upsert；同键写入串行化，避免并发重复创建。
// 跨实例并发收敛依赖未来对活动记忆的唯一约束，当前以进程内串行为足够防线。
const upsertChains = new Map<string, Promise<unknown>>();

function serializeUpsert<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = upsertChains.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(() => undefined, () => undefined);
  upsertChains.set(key, settled);
  void settled.then(() => {
    if (upsertChains.get(key) === settled) upsertChains.delete(key);
  });
  return next;
}

export async function listMemories(
  userId: string,
  filters?: ListMemoryFilters,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<Memory[]> {
  return dependencies.store.listMemories(userId, filters);
}

export async function upsertExplicitMemory(
  userId: string,
  rawInput: unknown,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<{ memory: Memory; created: boolean }> {
  const input = parseExplicitMemoryInput(rawInput);
  return serializeUpsert(`explicit:${userId}:${input.category}`, async () => {
    const existing = await dependencies.store.findActiveByCategory(userId, input.category);
    if (existing) {
      const memory = await dependencies.store.updateMemory(existing.id, userId, {
        content: input.content,
        validFrom: input.validFrom ?? null,
        validTo: input.validTo ?? null,
      });
      return { memory, created: false };
    }
    const memory = await dependencies.store.insertMemory({
      userId,
      kind: 'explicit',
      category: input.category,
      content: input.content,
      validFrom: input.validFrom ?? null,
      validTo: input.validTo ?? null,
    });
    return { memory, created: true };
  });
}

export async function createAnalyticMemory(
  userId: string,
  rawInput: unknown,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<Memory> {
  const input = parseAnalyticMemoryInput(rawInput);
  // 任务来源幂等：同一分析任务重复综合（如记忆写入后 saveProgress 崩溃）只保留一条记忆。
  if (input.sourceTaskId) {
    const existing = await dependencies.store.findAnalyticBySourceTask(userId, input.sourceTaskId);
    if (existing) return existing;
  }
  const essayIds = [...new Set(input.sources.map((source) => source.essayId))];
  const owned = await dependencies.store.countOwnedEssays(userId, essayIds);
  if (owned !== essayIds.length) {
    throw new Error('来源作文不存在或无权访问');
  }
  const memory = await dependencies.store.insertMemory({
    userId,
    kind: 'analytic',
    category: input.category,
    content: input.content,
    validFrom: input.validFrom,
    validTo: input.validTo,
    sourceTaskId: input.sourceTaskId ?? null,
  });
  await dependencies.store.replaceSources(memory.id, userId, input.sources);
  const saved = await dependencies.store.getOwnedMemory(memory.id, userId);
  return { ...memory, sources: saved?.sources ?? [] };
}

export async function updateMemory(
  userId: string,
  memoryId: string,
  rawInput: unknown,
  options?: { expectedUpdatedAt?: string },
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<Memory> {
  const input = parseUpdateMemoryInput(rawInput);
  const owned = await dependencies.store.getOwnedMemory(memoryId, userId);
  if (!owned) throw new MemoryNotFoundError();
  return dependencies.store.updateMemory(memoryId, userId, input, options?.expectedUpdatedAt);
}

export async function deleteMemory(
  userId: string,
  memoryId: string,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<void> {
  const owned = await dependencies.store.getOwnedMemory(memoryId, userId);
  if (!owned) throw new MemoryNotFoundError();
  await dependencies.store.deleteMemory(memoryId, userId);
}

export async function clearMemories(
  userId: string,
  rawInput: unknown,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<{ cleared: number; scope: MemoryClearScope }> {
  const input = parseClearMemoriesInput(rawInput);
  const cleared = await dependencies.store.clearMemories(userId, input.scope);
  return { cleared, scope: input.scope };
}

export async function invalidateMemoriesForEssay(
  userId: string,
  essayId: string,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<{ invalidated: number }> {
  const invalidated = await dependencies.store.invalidateAnalyticForEssay(userId, essayId);
  return { invalidated };
}

export async function tryListMemories(
  userId: string,
  filters?: ListMemoryFilters,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<{ memories: Memory[]; warning: MemoryWarning | null }> {
  try {
    return { memories: await dependencies.store.listMemories(userId, filters), warning: null };
  } catch {
    return {
      memories: [],
      warning: {
        code: 'memory_unavailable',
        operation: 'list_memories',
        message: '学习记忆暂不可用，本次答复未使用长期记忆',
      },
    };
  }
}

export async function tryUpsertExplicitMemory(
  userId: string,
  rawInput: unknown,
  dependencies: MemoryDependencies = defaultDependencies(),
): Promise<{ memory: Memory | null; created: boolean; warning: MemoryWarning | null }> {
  try {
    const { memory, created } = await upsertExplicitMemory(userId, rawInput, dependencies);
    return { memory, created, warning: null };
  } catch {
    return {
      memory: null,
      created: false,
      warning: {
        code: 'memory_unavailable',
        operation: 'save_explicit_memory',
        message: '学习记忆暂不可用，本次未能保存记忆',
      },
    };
  }
}
