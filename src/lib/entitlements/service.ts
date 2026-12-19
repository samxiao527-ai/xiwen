import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  EntitlementError,
  ReportAccessError,
  type EntitlementErrorCode,
  type ReportCreditBalance,
  type ReportCreditGrant,
  type ReportCreditKind,
  type ReportCreditReservation,
  type ReportCreditReservationStatus,
} from './types';

const KNOWN_CODES: EntitlementErrorCode[] = [
  'no_credit',
  'grant_expired',
  'grant_not_found',
  'order_mismatch',
  'attempt_conflict',
  'reservation_released',
  'report_mismatch',
  'report_already_bound',
  'invalid_request_id',
  'invalid_reason',
  'invalid_kind',
  'invalid_credits',
];

function throwEntitlementError(error: { message?: string } | null): never {
  const message = error?.message ?? '';
  const code = KNOWN_CODES.find((candidate) => message.includes(candidate));
  if (code) throw new EntitlementError(code, message);
  throw new Error(message || '权益服务暂时不可用');
}

interface GrantRow {
  id: string;
  user_id: string;
  order_id: string;
  kind: ReportCreditKind;
  total_credits: number;
  reserved_credits: number;
  committed_credits: number;
  revoked_credits: number;
  expires_at: string | null;
}

function toGrant(row: GrantRow, replayed = false): ReportCreditGrant {
  return {
    grantId: row.id,
    userId: row.user_id,
    orderId: row.order_id,
    kind: row.kind,
    totalCredits: row.total_credits,
    reservedCredits: row.reserved_credits,
    committedCredits: row.committed_credits,
    revokedCredits: row.revoked_credits,
    remainingCredits: row.total_credits - row.reserved_credits - row.committed_credits - row.revoked_credits,
    expiresAt: row.expires_at,
    replayed,
  };
}

interface ReservationRow {
  reservation_id: string;
  user_id: string;
  grant_id: string;
  order_id: string;
  request_id: string;
  status: ReportCreditReservationStatus;
  attempt_token: string;
  report_id: string | null;
  release_reason: string | null;
  expires_at: string;
  replayed: boolean;
}

function toReservation(row: ReservationRow): ReportCreditReservation {
  return {
    reservationId: row.reservation_id,
    userId: row.user_id,
    grantId: row.grant_id,
    orderId: row.order_id,
    requestId: row.request_id,
    status: row.status,
    attemptToken: row.attempt_token,
    reportId: row.report_id,
    releaseReason: row.release_reason,
    expiresAt: row.expires_at,
    replayed: row.replayed,
  };
}

export async function grantReportCredits(input: {
  userId: string;
  orderId: string;
  kind: ReportCreditKind;
  totalCredits: number;
  expiresAt?: string | null;
}): Promise<ReportCreditGrant> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc('grant_report_credits', {
    p_user_id: input.userId,
    p_order_id: input.orderId,
    p_kind: input.kind,
    p_total_credits: input.totalCredits,
    p_expires_at: input.expiresAt ?? null,
  });
  if (error) throwEntitlementError(error);
  const row = (Array.isArray(data) ? data[0] : data) as { grant_id: string; replayed: boolean } | undefined;
  if (!row) throw new Error('发放权益未返回结果');
  const { data: grant, error: grantError } = await admin.from('entitlement_grants').select('*').eq('id', row.grant_id).single();
  if (grantError) throw grantError;
  return toGrant(grant as GrantRow, row.replayed);
}

async function reserve(userId: string, orderId: string | null, requestId: string): Promise<ReportCreditReservation> {
  const { data, error } = await createSupabaseAdminClient().rpc('reserve_report_credit', {
    p_user_id: userId,
    p_order_id: orderId,
    p_request_id: requestId,
  });
  if (error) throwEntitlementError(error);
  const row = (Array.isArray(data) ? data[0] : data) as ReservationRow | undefined;
  if (!row) throw new Error('预占报告次数未返回结果');
  return toReservation(row);
}

export async function reserveReportCredit(userId: string, orderId: string, requestId: string): Promise<ReportCreditReservation> {
  return reserve(userId, orderId, requestId);
}

// 自动挑选最早到期且有剩余次数的 grant；挑选与加锁在同一事务内完成，并发安全。
export async function reserveAnyReportCredit(userId: string, requestId: string): Promise<ReportCreditReservation> {
  return reserve(userId, null, requestId);
}

export async function attachReportToReservation(reservationId: string, attemptToken: string, reportId: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('attach_report_to_reservation', {
    p_reservation_id: reservationId,
    p_attempt_token: attemptToken,
    p_report_id: reportId,
  });
  if (error) throwEntitlementError(error);
}

export async function commitReportCredit(reservationId: string, attemptToken: string, reportId: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('commit_report_credit', {
    p_reservation_id: reservationId,
    p_attempt_token: attemptToken,
    p_report_id: reportId,
  });
  if (error) throwEntitlementError(error);
}

export async function releaseReportCredit(reservationId: string, attemptToken: string, reason: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('release_report_credit', {
    p_reservation_id: reservationId,
    p_attempt_token: attemptToken,
    p_reason: reason,
  });
  if (error) throwEntitlementError(error);
}

export async function revokeReportCredits(orderId: string, reason: string): Promise<void> {
  const { error } = await createSupabaseAdminClient().rpc('revoke_report_credits', {
    p_order_id: orderId,
    p_reason: reason,
  });
  if (error) throwEntitlementError(error);
}

export async function recoverExpiredReportCredits(batchSize = 50): Promise<number> {
  const { data, error } = await createSupabaseAdminClient().rpc('recover_expired_report_credits', { p_batch_size: batchSize });
  if (error) throwEntitlementError(error);
  return typeof data === 'number' ? data : 0;
}

export async function getReportCreditBalance(userId: string): Promise<ReportCreditBalance> {
  const { data, error } = await createSupabaseAdminClient().from('entitlement_grants').select('*').eq('user_id', userId).order('created_at');
  if (error) throw error;
  const grants = ((data ?? []) as GrantRow[]).map((row) => toGrant(row));
  return { remainingCredits: grants.reduce((sum, grant) => sum + Math.max(0, grant.remainingCredits), 0), grants };
}

// 报告访问闸门：本人 + 有效预占绑定（reserved/committed）可看完整报告；
// 仅 released 绑定且报告未完成时只允许看 pending/failed 页（无 report_json 可泄）。
// 历史列表只批量识别完整报告权限；released 的失败/进行中报告语义不适用于这里。
export async function listFullAccessReportIds(
  admin: SupabaseClient,
  userId: string,
  reportIds: string[],
): Promise<Set<string>> {
  const ids = [...new Set(reportIds)];
  if (ids.length === 0) return new Set();
  const { data, error } = await admin.from('report_credit_reservations')
    .select('report_id').eq('user_id', userId).in('report_id', ids)
    .in('status', ['reserved', 'committed']);
  if (error) throw error;
  return new Set(((data ?? []) as Array<{ report_id: string | null }>).flatMap((row) => row.report_id ? [row.report_id] : []));
}

export async function requireReportAccess(userId: string, reportId: string, admin?: SupabaseClient): Promise<void> {
  const client = admin ?? createSupabaseAdminClient();
  const { data: report, error } = await client.from('reports').select('id,user_id,status').eq('id', reportId).maybeSingle();
  if (error) throw error;
  if (!report || report.user_id !== userId) throw new ReportAccessError('not_found');
  const { data: reservations, error: reservationError } = await client.from('report_credit_reservations')
    .select('status').eq('report_id', reportId).eq('user_id', userId);
  if (reservationError) throw reservationError;
  const statuses = ((reservations ?? []) as Array<{ status: ReportCreditReservationStatus }>).map((row) => row.status);
  if (statuses.includes('committed') || statuses.includes('reserved')) return;
  if (statuses.length > 0 && report.status !== 'complete') return;
  throw new ReportAccessError('payment_required');
}

export function gradingCreditRequestId(taskKey: string): string {
  return `grading:${taskKey}`;
}

// 任务流统一入口：以任务幂等键派生 requestId，重试/重放不重复扣次。
export async function reserveGradingTaskCredit(userId: string, taskKey: string): Promise<ReportCreditReservation> {
  return reserveAnyReportCredit(userId, gradingCreditRequestId(taskKey));
}

// 任务状态同步：挂接 pending 报告、完成核销、失败释放。幂等，可在每次单元执行后调用。
export async function syncGradingTaskCredit(
  userId: string,
  taskKey: string,
  task: { status: string; result?: Record<string, unknown> | null },
): Promise<void> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from('report_credit_reservations')
    .select('id,status,attempt_token,report_id').eq('user_id', userId).eq('request_id', gradingCreditRequestId(taskKey)).maybeSingle();
  if (error) throw error;
  if (!data) return;
  const reservation = data as { id: string; status: ReportCreditReservationStatus; attempt_token: string; report_id: string | null };
  const reportId = typeof task.result?.reportId === 'string' ? task.result.reportId : null;
  if (reportId && !reservation.report_id && reservation.status === 'reserved') {
    await attachReportToReservation(reservation.id, reservation.attempt_token, reportId);
  }
  if (task.status === 'complete' && reportId && reservation.status !== 'committed') {
    await commitReportCredit(reservation.id, reservation.attempt_token, reportId);
    return;
  }
  if ((task.status === 'failed' || task.status === 'cancelled') && reservation.status === 'reserved') {
    await releaseReportCredit(reservation.id, reservation.attempt_token, task.status === 'failed' ? 'grading_failed' : 'task_cancelled');
  }
}

export {
  EntitlementError,
  ReportAccessError,
  type ReportCreditBalance,
  type ReportCreditGrant,
  type ReportCreditKind,
  type ReportCreditReservation,
  type ReportCreditReservationStatus,
} from './types';
