import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Memory, MemoryCategory, MemoryClearScope, MemoryKind, MemorySource, MemoryStatus } from './schema';

export class MemoryNotFoundError extends Error {
  constructor() {
    super('记忆不存在或无权访问');
    this.name = 'MemoryNotFoundError';
  }
}

export class MemoryConflictError extends Error {
  constructor() {
    super('记忆已被其他会话修改，请刷新后重试');
    this.name = 'MemoryConflictError';
  }
}

export interface ListMemoryFilters {
  kind?: MemoryKind;
  includeInvalid?: boolean;
}

export interface MemoryPatch {
  category?: MemoryCategory;
  content?: string;
  status?: MemoryStatus;
  validFrom?: string | null;
  validTo?: string | null;
}

export interface NewMemory {
  userId: string;
  kind: MemoryKind;
  category: MemoryCategory;
  content: string;
  validFrom?: string | null;
  validTo?: string | null;
  sourceTaskId?: string | null;
}

export interface NewMemorySource {
  essayId: string;
  revisionId?: string | null;
}

export interface MemoryStore {
  listMemories(userId: string, filters?: ListMemoryFilters): Promise<Memory[]>;
  findActiveByCategory(userId: string, category: MemoryCategory): Promise<Memory | null>;
  findAnalyticBySourceTask(userId: string, sourceTaskId: string): Promise<Memory | null>;
  getOwnedMemory(memoryId: string, userId: string): Promise<Memory | null>;
  insertMemory(args: NewMemory): Promise<Memory>;
  updateMemory(memoryId: string, userId: string, patch: MemoryPatch, expectedUpdatedAt?: string): Promise<Memory>;
  deleteMemory(memoryId: string, userId: string): Promise<void>;
  clearMemories(userId: string, scope: MemoryClearScope): Promise<number>;
  replaceSources(memoryId: string, userId: string, sources: NewMemorySource[]): Promise<MemorySource[]>;
  countOwnedEssays(userId: string, essayIds: string[]): Promise<number>;
  invalidateAnalyticForEssay(userId: string, essayId: string): Promise<number>;
}

interface MemoryRow {
  id: string;
  user_id: string;
  kind: MemoryKind;
  category: MemoryCategory;
  content: string;
  status: MemoryStatus;
  valid_from: string | null;
  valid_to: string | null;
  source_task_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MemorySourceRow {
  id: string;
  memory_id: string;
  user_id: string;
  essay_id: string;
  revision_id: string | null;
  created_at: string;
}

function mapSource(row: MemorySourceRow): MemorySource {
  return {
    id: row.id,
    memoryId: row.memory_id,
    userId: row.user_id,
    essayId: row.essay_id,
    revisionId: row.revision_id,
    createdAt: row.created_at,
  };
}

function mapRow(row: MemoryRow, sources: MemorySource[]): Memory {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    category: row.category,
    content: row.content,
    status: row.status,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    sourceTaskId: row.source_task_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sources,
  };
}

async function attachSources(admin: SupabaseClient, memories: Memory[]): Promise<Memory[]> {
  if (memories.length === 0) return memories;
  const { data, error } = await admin.from('memory_sources')
    .select('*').in('memory_id', memories.map((memory) => memory.id));
  if (error) throw error;
  const rows = (data ?? []) as MemorySourceRow[];
  const byMemory = new Map<string, MemorySource[]>();
  for (const row of rows) {
    const list = byMemory.get(row.memory_id) ?? [];
    list.push(mapSource(row));
    byMemory.set(row.memory_id, list);
  }
  return memories.map((memory) => ({ ...memory, sources: byMemory.get(memory.id) ?? [] }));
}

export function createDbMemoryStore(admin: SupabaseClient): MemoryStore {
  return {
    async listMemories(userId, filters) {
      let query = admin.from('learning_memories').select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (filters?.kind) query = query.eq('kind', filters.kind);
      if (!filters?.includeInvalid) query = query.eq('status', 'active');
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data ?? []) as MemoryRow[];
      return attachSources(admin, rows.map((row) => mapRow(row, [])));
    },

    async findActiveByCategory(userId, category) {
      const { data, error } = await admin.from('learning_memories')
        .select('*')
        .eq('user_id', userId)
        .eq('kind', 'explicit')
        .eq('category', category)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const [memory] = await attachSources(admin, [mapRow(data as MemoryRow, [])]);
      return memory;
    },

    async findAnalyticBySourceTask(userId, sourceTaskId) {
      const { data, error } = await admin.from('learning_memories')
        .select('*')
        .eq('user_id', userId)
        .eq('kind', 'analytic')
        .eq('source_task_id', sourceTaskId)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const [memory] = await attachSources(admin, [mapRow(data as MemoryRow, [])]);
      return memory;
    },

    async getOwnedMemory(memoryId, userId) {
      const { data, error } = await admin.from('learning_memories')
        .select('*')
        .eq('id', memoryId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const [memory] = await attachSources(admin, [mapRow(data as MemoryRow, [])]);
      return memory;
    },

    async insertMemory(args) {
      const { data, error } = await admin.from('learning_memories').insert({
        user_id: args.userId,
        kind: args.kind,
        category: args.category,
        content: args.content,
        status: 'active',
        valid_from: args.validFrom ?? null,
        valid_to: args.validTo ?? null,
        source_task_id: args.sourceTaskId ?? null,
      }).select().single();
      // 来源任务键冲突：并发或崩溃重跑时读回已存在的同来源记忆，不重复创建。
      if (error?.code === '23505' && args.sourceTaskId) {
        const existing = await this.findAnalyticBySourceTask(args.userId, args.sourceTaskId);
        if (existing) return existing;
      }
      if (error) throw error;
      return mapRow(data as MemoryRow, []);
    },

    async updateMemory(memoryId, userId, patch, expectedUpdatedAt) {
      const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.category !== undefined) row.category = patch.category;
      if (patch.content !== undefined) row.content = patch.content;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.validFrom !== undefined) row.valid_from = patch.validFrom;
      if (patch.validTo !== undefined) row.valid_to = patch.validTo;
      let query = admin.from('learning_memories').update(row)
        .eq('id', memoryId)
        .eq('user_id', userId)
        .select();
      if (expectedUpdatedAt !== undefined) {
        query = query.eq('updated_at', expectedUpdatedAt);
      }
      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      if (!data) {
        const owned = await this.getOwnedMemory(memoryId, userId);
        if (!owned) throw new MemoryNotFoundError();
        throw new MemoryConflictError();
      }
      const [memory] = await attachSources(admin, [mapRow(data as MemoryRow, [])]);
      return memory;
    },

    async deleteMemory(memoryId, userId) {
      const { data, error } = await admin.from('learning_memories')
        .delete()
        .eq('id', memoryId)
        .eq('user_id', userId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new MemoryNotFoundError();
    },

    async clearMemories(userId, scope) {
      let query = admin.from('learning_memories').delete().eq('user_id', userId).select('id');
      if (scope !== 'all') query = query.eq('kind', scope);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).length;
    },

    async replaceSources(memoryId, userId, next) {
      const owned = await this.getOwnedMemory(memoryId, userId);
      if (!owned) throw new MemoryNotFoundError();
      const { error: deleteError } = await admin.from('memory_sources').delete().eq('memory_id', memoryId);
      if (deleteError) throw deleteError;
      if (next.length === 0) return [];
      const { data, error } = await admin.from('memory_sources')
        .insert(next.map((source) => ({
          memory_id: memoryId,
          user_id: userId,
          essay_id: source.essayId,
          revision_id: source.revisionId ?? null,
        })))
        .select();
      if (error) throw error;
      return ((data ?? []) as MemorySourceRow[]).map(mapSource);
    },

    async countOwnedEssays(userId, essayIds) {
      const unique = [...new Set(essayIds)];
      if (unique.length === 0) return 0;
      const { count, error } = await admin.from('essays')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .in('id', unique);
      if (error) throw error;
      return count ?? 0;
    },

    async invalidateAnalyticForEssay(userId, essayId) {
      const { data: linked, error: linkedError } = await admin.from('memory_sources')
        .select('memory_id')
        .eq('user_id', userId)
        .eq('essay_id', essayId);
      if (linkedError) throw linkedError;
      const memoryIds = [...new Set((linked ?? []).map((row) => (row as { memory_id: string }).memory_id))];
      let invalidated = 0;
      if (memoryIds.length > 0) {
        const { data, error } = await admin.from('learning_memories')
          .update({ status: 'invalid', updated_at: new Date().toISOString() })
          .eq('user_id', userId)
          .eq('kind', 'analytic')
          .eq('status', 'active')
          .in('id', memoryIds)
          .select('id');
        if (error) throw error;
        invalidated = (data ?? []).length;
      }
      const { error: deleteError } = await admin.from('memory_sources')
        .delete()
        .eq('user_id', userId)
        .eq('essay_id', essayId);
      if (deleteError) throw deleteError;
      return invalidated;
    },
  };
}
