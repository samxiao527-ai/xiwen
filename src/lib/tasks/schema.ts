import { z } from 'zod';

export const TASK_KINDS = ['grading', 'cross_essay_analysis'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_STATUSES = ['pending', 'running', 'complete', 'failed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TERMINAL_STATUSES: readonly TaskStatus[] = ['complete', 'failed', 'cancelled'];

export interface Task {
  id: string;
  userId: string;
  kind: TaskKind;
  status: TaskStatus;
  stage: string;
  input: unknown;
  result: Record<string, unknown> | null;
  idempotencyKey: string;
  completedUnits: number;
  totalUnits: number | null;
  attemptCount: number;
  leaseExpiresAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export function isTerminalStatus(status: TaskStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export const createTaskSchema = z.object({
  kind: z.enum(TASK_KINDS),
  idempotencyKey: z.string().trim().min(1, '缺少幂等键').max(200, '幂等键过长'),
  input: z.record(z.string(), z.unknown()),
});

export type CreateTaskBody = z.infer<typeof createTaskSchema>;
