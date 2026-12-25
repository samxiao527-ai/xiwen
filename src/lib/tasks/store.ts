import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Task, TaskKind, TaskStatus } from './schema';

export class TaskNotFoundError extends Error {
  constructor() {
    super('任务不存在或无权访问');
    this.name = 'TaskNotFoundError';
  }
}

export class TaskConflictError extends Error {
  constructor(message = '任务正在执行中，请稍后重试') {
    super(message);
    this.name = 'TaskConflictError';
  }
}

export class InvalidTaskTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTaskTransitionError';
  }
}

export interface TaskProgress {
  completedUnits: number;
  stage: string;
  result: Record<string, unknown> | null;
  status: TaskStatus;
}

export interface TaskStore {
  insertTask(args: {
    userId: string;
    kind: TaskKind;
    idempotencyKey: string;
    input: unknown;
    totalUnits: number | null;
  }): Promise<Task>;
  getOwnedTask(taskId: string, userId: string): Promise<Task>;
  claimLease(
    task: Task,
    leaseExpiresAt: Date,
    now: Date,
    options?: { countAttempt: boolean },
  ): Promise<Task | null>;
  saveProgress(taskId: string, userId: string, progress: TaskProgress, now: Date): Promise<Task>;
  markFailed(taskId: string, userId: string, error: string, now: Date): Promise<Task>;
  requeue(
    taskId: string,
    userId: string,
    progress: { attemptCount: number; retryAt: Date; stage: string; result: Record<string, unknown> },
    now: Date,
  ): Promise<Task>;
  retry(taskId: string, userId: string, now: Date): Promise<Task>;
  cancel(taskId: string, userId: string, now: Date): Promise<Task>;
}

interface TaskRow {
  id: string;
  user_id: string;
  kind: TaskKind;
  status: TaskStatus;
  stage: string;
  input: unknown;
  result: Record<string, unknown> | null;
  idempotency_key: string;
  completed_units: number;
  total_units: number | null;
  attempt_count: number;
  lease_expires_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: TaskRow): Task {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    status: row.status,
    stage: row.stage,
    input: row.input,
    result: row.result,
    idempotencyKey: row.idempotency_key,
    completedUnits: row.completed_units,
    totalUnits: row.total_units,
    attemptCount: row.attempt_count,
    leaseExpiresAt: row.lease_expires_at,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createDbTaskStore(admin: SupabaseClient): TaskStore {
  return {
    async insertTask({ userId, kind, idempotencyKey, input, totalUnits }) {
      const { data, error } = await admin.from('tasks').insert({
        user_id: userId,
        kind,
        status: 'pending',
        idempotency_key: idempotencyKey,
        input,
        total_units: totalUnits,
      }).select().single();
      if (error?.code === '23505') {
        const existing = await admin.from('tasks').select()
          .eq('user_id', userId).eq('idempotency_key', idempotencyKey).maybeSingle();
        if (existing.data) return mapRow(existing.data as TaskRow);
      }
      if (error) throw error;
      return mapRow(data as TaskRow);
    },

    async getOwnedTask(taskId, userId) {
      const { data, error } = await admin.from('tasks').select()
        .eq('id', taskId).eq('user_id', userId).maybeSingle();
      if (error) throw error;
      if (!data) throw new TaskNotFoundError();
      return mapRow(data as TaskRow);
    },

    async claimLease(task, leaseExpiresAt, now, { countAttempt } = { countAttempt: true }) {
      let query = admin.from('tasks')
        .update({
          status: 'running',
          lease_expires_at: leaseExpiresAt.toISOString(),
          attempt_count: task.attemptCount + (countAttempt ? 1 : 0),
          updated_at: now.toISOString(),
        })
        .eq('id', task.id)
        .eq('user_id', task.userId)
        .in('status', ['pending', 'running']);
      if (task.leaseExpiresAt === null) {
        query = query.is('lease_expires_at', null);
      } else {
        query = query
          .eq('lease_expires_at', task.leaseExpiresAt)
          .lt('lease_expires_at', now.toISOString());
      }
      const { data, error } = await query.select().maybeSingle();
      if (error) throw error;
      return data ? mapRow(data as TaskRow) : null;
    },

    async saveProgress(taskId, userId, progress, now) {
      const { data, error } = await admin.from('tasks')
        .update({
          completed_units: progress.completedUnits,
          stage: progress.stage,
          result: progress.result,
          status: progress.status,
          lease_expires_at: null,
          updated_at: now.toISOString(),
        })
        .eq('id', taskId)
        .eq('user_id', userId)
        .in('status', ['pending', 'running'])
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) return this.getOwnedTask(taskId, userId);
      return mapRow(data as TaskRow);
    },

    async markFailed(taskId, userId, error, now) {
      const { data, error: updateError } = await admin.from('tasks')
        .update({
          status: 'failed',
          error,
          lease_expires_at: null,
          updated_at: now.toISOString(),
        })
        .eq('id', taskId)
        .eq('user_id', userId)
        .in('status', ['pending', 'running'])
        .select()
        .maybeSingle();
      if (updateError) throw updateError;
      if (!data) return this.getOwnedTask(taskId, userId);
      return mapRow(data as TaskRow);
    },

    async requeue(taskId, userId, { attemptCount, retryAt, stage, result }, now) {
      const { data, error } = await admin.from('tasks')
        .update({
          status: 'pending',
          stage,
          result,
          attempt_count: attemptCount,
          error: null,
          lease_expires_at: retryAt.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq('id', taskId)
        .eq('user_id', userId)
        .in('status', ['pending', 'running'])
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) return this.getOwnedTask(taskId, userId);
      return mapRow(data as TaskRow);
    },
    async retry(taskId, userId, now) {
      const current = await this.getOwnedTask(taskId, userId);
      if (current.status !== 'failed') throw new InvalidTaskTransitionError('只有失败的任务可以重试');
      const { data, error } = await admin.from('tasks')
        .update({
          status: 'pending',
          // 重试把 stage 重置为进行中状态：客户端不再沿用失败前的旧 stage 文案。
          stage: 'queued',
          error: null,
          attempt_count: 0,
          result: { ...(current.result ?? {}), _retryCount: 0 },
          lease_expires_at: null,
          updated_at: now.toISOString(),
        })
        .eq('id', taskId)
        .eq('user_id', userId)
        .eq('status', 'failed')
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new InvalidTaskTransitionError('任务状态已变化，请刷新后重试');
      return mapRow(data as TaskRow);
    },

    async cancel(taskId, userId, now) {
      const current = await this.getOwnedTask(taskId, userId);
      if (current.status !== 'pending' && current.status !== 'running') {
        throw new InvalidTaskTransitionError('任务已结束，无法取消');
      }
      const { data, error } = await admin.from('tasks')
        .update({
          status: 'cancelled',
          lease_expires_at: null,
          updated_at: now.toISOString(),
        })
        .eq('id', taskId)
        .eq('user_id', userId)
        .in('status', ['pending', 'running'])
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new InvalidTaskTransitionError('任务状态已变化，请刷新后重试');
      return mapRow(data as TaskRow);
    },
  };
}
