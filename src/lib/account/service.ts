import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { removeUserMaterials } from '@/lib/material-store';
import { CURRENT_TERMS_VERSION } from './terms';

type Admin = SupabaseClient;

export class ConsentVersionError extends Error {
  constructor() {
    super(`条款版本不符，当前版本为 ${CURRENT_TERMS_VERSION}，请刷新页面后重新同意`);
    this.name = 'ConsentVersionError';
  }
}

export const ACCOUNT_DELETE_CONFIRMATION = 'DELETE';

export class AccountConfirmationError extends Error {
  constructor(message?: string) {
    super(message ?? `注销账号是高风险操作，请提交 confirmation: "${ACCOUNT_DELETE_CONFIRMATION}" 并输入本人邮箱再次确认`);
    this.name = 'AccountConfirmationError';
  }
}

interface ConsentRow {
  terms_version: string;
  consented_at: string;
}

export interface ConsentStatus {
  currentVersion: string;
  consent: { termsVersion: string; consentedAt: string } | null;
  upToDate: boolean;
}

export async function getConsentStatus(admin: Admin, userId: string): Promise<ConsentStatus> {
  const { data, error } = await admin.from('consent_records')
    .select('terms_version, consented_at').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const row = data as ConsentRow | null;
  return {
    currentVersion: CURRENT_TERMS_VERSION,
    consent: row ? { termsVersion: row.terms_version, consentedAt: row.consented_at } : null,
    upToDate: row?.terms_version === CURRENT_TERMS_VERSION,
  };
}

export async function recordConsent(
  admin: Admin,
  userId: string,
  version: unknown,
): Promise<{ termsVersion: string; consentedAt: string }> {
  if (version !== CURRENT_TERMS_VERSION) throw new ConsentVersionError();
  const { data: existing, error: readError } = await admin.from('consent_records')
    .select('terms_version, consented_at').eq('user_id', userId).maybeSingle();
  if (readError) throw readError;
  const row = existing as ConsentRow | null;
  // 同一版本重复同意保持首次同意时间；版本升级才刷新。
  if (row && row.terms_version === CURRENT_TERMS_VERSION) {
    return { termsVersion: row.terms_version, consentedAt: row.consented_at };
  }
  const now = new Date().toISOString();
  const { data, error } = await admin.from('consent_records').upsert({
    user_id: userId,
    terms_version: CURRENT_TERMS_VERSION,
    consented_at: now,
    updated_at: now,
  }).select('terms_version, consented_at').single();
  if (error) throw error;
  await writeAudit(admin, userId, 'consent_recorded', { termsVersion: CURRENT_TERMS_VERSION });
  return { termsVersion: data.terms_version, consentedAt: data.consented_at };
}

const DELETION_STEPS = ['revoke_entitlements', 'delete_content', 'delete_auth_user'] as const;
type DeletionStep = (typeof DELETION_STEPS)[number];

interface StepRecord {
  status: 'complete' | 'failed';
  at: string;
  detail?: Record<string, unknown>;
}

interface DeletionJob {
  id: string;
  user_id: string;
  status: 'pending' | 'running' | 'complete' | 'failed';
  current_step: string;
  steps: Partial<Record<DeletionStep, StepRecord>>;
  error: string | null;
}

export class AccountDeletionInProgressError extends Error {
  constructor() {
    super('注销正在进行中，请稍候；若长时间未完成请重新提交');
    this.name = 'AccountDeletionInProgressError';
  }
}

// running 状态超过该时长视为执行者已崩溃，允许续跑接管。
const RUNNING_JOB_STALE_MS = 10 * 60 * 1000;

export async function requestAccountDeletion(
  admin: Admin,
  userId: string,
  accountEmail: string,
  confirmation: unknown,
  emailConfirmation: unknown,
): Promise<{ jobId: string; summary: Record<string, number> }> {
  if (confirmation !== ACCOUNT_DELETE_CONFIRMATION) throw new AccountConfirmationError();
  if (typeof emailConfirmation !== 'string' || emailConfirmation.trim().toLowerCase() !== accountEmail.toLowerCase()) {
    throw new AccountConfirmationError('请输入本人邮箱完成二次确认');
  }

  const { data: existing, error: findError } = await admin.from('account_deletion_jobs')
    .select('id, user_id, status, current_step, steps, error, updated_at')
    .eq('user_id', userId).in('status', ['pending', 'running', 'failed'])
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (findError) throw findError;

  let job = existing as (DeletionJob & { updated_at: string }) | null;
  if (job?.status === 'running'
    && Date.now() - new Date(job.updated_at).getTime() < RUNNING_JOB_STALE_MS) {
    throw new AccountDeletionInProgressError();
  }
  if (!job) {
    const { data, error } = await admin.from('account_deletion_jobs')
      .insert({ user_id: userId }).select('id, user_id, status, current_step, steps, error, updated_at').single();
    if (error) {
      // 并发下部分唯一索引兜底：另一个请求已建活跃任务，按进行中处理。
      if (error.code === '23505') throw new AccountDeletionInProgressError();
      throw error;
    }
    job = data as DeletionJob & { updated_at: string };
  }
  await writeAudit(admin, userId, 'deletion_requested', { jobId: job.id });
  return runDeletionJob(admin, job);
}

async function runDeletionJob(
  admin: Admin,
  job: DeletionJob,
): Promise<{ jobId: string; summary: Record<string, number> }> {
  const steps: Partial<Record<DeletionStep, StepRecord>> = { ...job.steps };
  const mark = async (step: DeletionStep, record: StepRecord) => {
    steps[step] = record;
    const { error } = await admin.from('account_deletion_jobs')
      .update({ steps, current_step: step, updated_at: new Date().toISOString() }).eq('id', job.id);
    if (error) throw error;
  };

  const { error: runningError } = await admin.from('account_deletion_jobs')
    .update({ status: 'running', error: null, updated_at: new Date().toISOString() }).eq('id', job.id);
  if (runningError) throw runningError;

  // 续跑时从已完成步骤回填计数，保证响应与审计摘要完整。
  const priorCounts = (steps.delete_content?.detail as { counts?: Record<string, number> } | undefined)?.counts;
  let summary: Record<string, number> = priorCounts ? { ...priorCounts } : {};
  try {
    if (steps.revoke_entitlements?.status !== 'complete') {
      // 权益账本尚未上线（计划 D）；步骤保留在编排中，D 落地后在此撤销未使用权益。
      await mark('revoke_entitlements', {
        status: 'complete',
        at: new Date().toISOString(),
        detail: { note: '权益表尚未上线，无未使用权益需要撤销' },
      });
    }

    if (steps.delete_content?.status !== 'complete') {
      summary = await deleteAllUserContent(admin, job.user_id);
      await mark('delete_content', { status: 'complete', at: new Date().toISOString(), detail: { counts: summary } });
    }

    if (steps.delete_auth_user?.status !== 'complete') {
      const { error } = await admin.auth.admin.deleteUser(job.user_id);
      if (error && !/not found/i.test(error.message)) throw error;
      await mark('delete_auth_user', {
        status: 'complete',
        at: new Date().toISOString(),
        detail: {
          // orders/refunds/entitlement_* 以 on delete cascade 引用 auth.users，随账号删除一并移除；
          // payment_events 为 on delete set null：行留存（对账需要），仅断开订单关联。
          // 当前无真实支付（计划 C 未上线），无依法必须留存的交易记录；
          // 真实收费前需定案订单匿名化留存（见计划 G 闸门与评审记录）。
          cascades: ['orders', 'refunds', 'entitlement_grants', 'report_credit_reservations', 'entitlement_ledger'],
          retained: ['payment_events'],
        },
      });
    }
  } catch (cause) {
    const message = (cause instanceof Error ? cause.message : String(cause)).slice(0, 200);
    const failedStep = DELETION_STEPS.find((step) => steps[step]?.status !== 'complete') ?? 'delete_content';
    steps[failedStep] = { status: 'failed', at: new Date().toISOString() };
    await admin.from('account_deletion_jobs')
      .update({ status: 'failed', error: message, steps, updated_at: new Date().toISOString() }).eq('id', job.id);
    await writeAudit(admin, job.user_id, 'deletion_failed', { jobId: job.id, step: failedStep, error: message });
    throw cause;
  }

  const { error: completeError } = await admin.from('account_deletion_jobs')
    .update({ status: 'complete', completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id);
  if (completeError) throw completeError;
  await writeAudit(admin, job.user_id, 'deletion_completed', { jobId: job.id, counts: summary });
  return { jobId: job.id, summary };
}

async function deleteAllUserContent(admin: Admin, userId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const remove = async (label: string, table: string, column = 'user_id', value: string = userId) => {
    const { count, error } = await admin.from(table).delete({ count: 'exact' }).eq(column, value);
    if (error) throw error;
    counts[label] = count ?? 0;
  };

  // 顺序按外键依赖排列；每一步都是幂等删除，失败重跑不会产生重复或残留。
  await removeUserMaterials(admin, userId);
  await remove('exports', 'account_exports');
  await remove('consents', 'consent_records');
  await remove('trainingConsents', 'training_consent_records');
  await remove('attachments', 'attachments');
  await remove('memorySources', 'memory_sources');
  await remove('memories', 'learning_memories');
  await remove('essayObservations', 'essay_observations');
  await remove('analysisTaskRevisions', 'analysis_task_revisions');
  await remove('messages', 'messages');
  await remove('conversations', 'conversations');
  await remove('reports', 'reports');
  await remove('revisions', 'essay_revisions');
  await remove('essays', 'essays');
  await remove('materials', 'essay_materials');
  await remove('tasks', 'tasks');
  await remove('usageEvents', 'usage_events');
  await remove('tokenUsageEvents', 'llm_token_usage_events');
  await remove('usageReservations', 'usage_reservations');
  await remove('usageCounters', 'usage_counters');
  const { count: rateCount, error: rateError } = await admin.from('api_rate_limits')
    .delete({ count: 'exact' }).eq('identity_type', 'user').eq('identity', userId);
  if (rateError) throw rateError;
  counts.rateLimits = rateCount ?? 0;
  return counts;
}

async function writeAudit(admin: Admin, userId: string, action: string, detail: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from('account_audit_log').insert({ user_id: userId, action, detail });
  if (error) throw error;
}
