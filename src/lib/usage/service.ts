import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { FreeQaDeniedError, type FreeQaReservation } from './types';

const QUOTA_RETRY_SECONDS = 24 * 60 * 60;

function numericEnv(name: string, fallback: number | null, integer = false): number | null {
  const configured = process.env[name]?.trim();
  if (!configured) return fallback;
  const value = Number(configured);
  if (!Number.isFinite(value) || value < 0 || (integer && !Number.isSafeInteger(value))) throw new Error(`${name} 配置无效`);
  return value;
}

export function usageLimits() {
  const maxProviderCalls = numericEnv('MODEL_QA_MAX_PROVIDER_CALLS', 3, true)!;
  const callLimit = numericEnv('MODEL_DAILY_CALL_LIMIT', 100, true)!;
  const unknownLimit = numericEnv('MODEL_UNKNOWN_CALL_LIMIT', 20, true)!;
  if (maxProviderCalls < 1 || maxProviderCalls > 10 || callLimit < 1 || unknownLimit < 1) throw new Error('模型调用限制配置无效');
  return {
    dailyBudget: numericEnv('MODEL_DAILY_BUDGET_CNY', null),
    maxCost: numericEnv('MODEL_QA_MAX_COST_CNY', 0)!,
    maxProviderCalls,
    callLimit,
    unknownLimit,
  };
}

function throwUsageError(error: { message?: string } | null): never {
  const message = error?.message ?? '';
  if (message.includes('quota_exceeded')) {
    throw new FreeQaDeniedError('quota_exceeded', '今天的 5 次免费答疑已用完，明天再来，或查看匿名示例报告。', QUOTA_RETRY_SECONDS);
  }
  if (message.includes('budget_exceeded') || message.includes('unknown_limit_exceeded') || message.includes('call_limit_exceeded')) {
    throw new FreeQaDeniedError('budget_exceeded', '今日免费答疑暂时达到服务预算，请明天再试。', QUOTA_RETRY_SECONDS);
  }
  throw new Error(message || '用量服务暂时不可用');
}

interface ReservationRow {
  reservation_id: string;
  user_id: string;
  request_id: string;
  usage_date: string;
  status: FreeQaReservation['status'];
  attempt_token: string;
  result: unknown;
  expires_at: string;
  replayed: boolean;
}

export async function reserveFreeQa(userId: string, requestId: string): Promise<FreeQaReservation> {
  const limits = usageLimits();
  const admin = createSupabaseAdminClient();
  // 失败关闭：无法确认有界回收成功时不继续增加预留，后续请求可重试回收。
  const { error: recoveryError } = await admin.rpc('recover_expired_usage', { p_batch_size: 50 });
  if (recoveryError) throwUsageError(recoveryError);
  const { data, error } = await admin.rpc('reserve_free_qa', {
    p_user_id: userId,
    p_request_id: requestId,
    p_daily_budget_cny: limits.dailyBudget,
    p_max_cost_cny: limits.maxCost,
    p_call_limit: limits.callLimit,
    p_unknown_limit: limits.unknownLimit,
    p_max_provider_calls: limits.maxProviderCalls,
  });
  if (error) throwUsageError(error);
  const row = (Array.isArray(data) ? data[0] : data) as ReservationRow | undefined;
  if (!row) throw new Error('预占额度未返回结果');
  return {
    reservationId: row.reservation_id,
    userId: row.user_id,
    requestId: row.request_id,
    usageDate: row.usage_date,
    status: row.status,
    attemptToken: row.attempt_token,
    result: row.result ?? undefined,
    expiresAt: row.expires_at,
    replayed: row.replayed,
  };
}

export async function commitFreeQaUsage(input: {
  reservationId: string;
  attemptToken: string;
  result?: unknown;
}): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('commit_free_qa_usage', {
    p_reservation_id: input.reservationId,
    p_attempt_token: input.attemptToken,
    p_result: input.result ?? null,
  });
  if (error) throwUsageError(error);
}

export async function releaseFreeQaReservation(reservationId: string, attemptToken: string, reason: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('release_free_qa_reservation', {
    p_reservation_id: reservationId,
    p_attempt_token: attemptToken,
    p_reason: reason,
  });
  if (error) throwUsageError(error);
}

export async function safelyReleaseFreeQaReservation(
  reservation: FreeQaReservation,
  reason: string,
  release: typeof releaseFreeQaReservation = releaseFreeQaReservation,
): Promise<void> {
  try {
    await release(reservation.reservationId, reservation.attemptToken, reason);
  } catch (error) {
    console.error('[usage] 释放预占失败，等待租约过期恢复', error);
  }
}

export async function beginUsageCall(input: {
  userId: string;
  reservationId: string;
  attemptToken: string;
  providerCallId: string;
  kind: 'model' | 'retrieval' | 'retry';
}): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('begin_usage_call', {
    p_user_id: input.userId,
    p_reservation_id: input.reservationId,
    p_attempt_token: input.attemptToken,
    p_provider_call_id: input.providerCallId,
    p_event_kind: input.kind,
  });
  if (error) throwUsageError(error);
}

export async function recoverExpiredUsage(batchSize = 50): Promise<number> {
  const { data, error } = await createSupabaseAdminClient().rpc('recover_expired_usage', { p_batch_size: batchSize });
  if (error) throwUsageError(error);
  return typeof data === 'number' ? data : 0;
}

export async function recordUsageCost(input: {
  userId: string;
  reservationId?: string;
  attemptToken?: string;
  providerCallId?: string;
  kind: 'model' | 'ocr' | 'retrieval' | 'retry';
  inputTokens: number | null;
  outputTokens: number | null;
  costCny: number | null;
  reason?: string;
}): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('record_usage_cost', {
    p_user_id: input.userId,
    p_reservation_id: input.reservationId ?? null,
    p_attempt_token: input.attemptToken ?? null,
    p_provider_call_id: input.providerCallId ?? crypto.randomUUID(),
    p_event_kind: input.kind,
    p_input_tokens: input.inputTokens,
    p_output_tokens: input.outputTokens,
    p_cost_cny: input.costCny,
    p_call_limit: usageLimits().callLimit,
    p_unknown_limit: usageLimits().unknownLimit,
    p_reason: input.reason ?? null,
  });
  if (error) throwUsageError(error);
}
