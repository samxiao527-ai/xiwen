import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CURRENT_TRAINING_TERMS_VERSION } from './terms';

type Admin = SupabaseClient;

export class TrainingConsentVersionError extends Error {
  constructor() {
    super(`数据训练条款版本不符，当前版本为 ${CURRENT_TRAINING_TERMS_VERSION}，请刷新页面后重新同意`);
    this.name = 'TrainingConsentVersionError';
  }
}

interface TrainingConsentRow {
  terms_version: string;
  consented_at: string;
}

export interface TrainingConsentStatus {
  currentVersion: string;
  consent: { termsVersion: string; consentedAt: string } | null;
  upToDate: boolean;
}

export async function getTrainingConsentStatus(admin: Admin, userId: string): Promise<TrainingConsentStatus> {
  const { data, error } = await admin.from('training_consent_records')
    .select('terms_version, consented_at').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  const row = data as TrainingConsentRow | null;
  return {
    currentVersion: CURRENT_TRAINING_TERMS_VERSION,
    consent: row ? { termsVersion: row.terms_version, consentedAt: row.consented_at } : null,
    upToDate: row?.terms_version === CURRENT_TRAINING_TERMS_VERSION,
  };
}

export async function recordTrainingConsent(
  admin: Admin,
  userId: string,
  version: unknown,
): Promise<{ termsVersion: string; consentedAt: string }> {
  if (version !== CURRENT_TRAINING_TERMS_VERSION) throw new TrainingConsentVersionError();
  const { data: existing, error: readError } = await admin.from('training_consent_records')
    .select('terms_version, consented_at').eq('user_id', userId).maybeSingle();
  if (readError) throw readError;
  const row = existing as TrainingConsentRow | null;
  // 同一版本重复同意保持首次同意时间；版本升级才刷新。
  if (row && row.terms_version === CURRENT_TRAINING_TERMS_VERSION) {
    return { termsVersion: row.terms_version, consentedAt: row.consented_at };
  }
  const now = new Date().toISOString();
  const { data, error } = await admin.from('training_consent_records').upsert({
    user_id: userId,
    terms_version: CURRENT_TRAINING_TERMS_VERSION,
    consented_at: now,
    updated_at: now,
  }).select('terms_version, consented_at').single();
  if (error) throw error;
  const { error: auditError } = await admin.from('account_audit_log').insert({
    user_id: userId,
    action: 'training_consent_recorded',
    detail: { termsVersion: CURRENT_TRAINING_TERMS_VERSION },
  });
  if (auditError) throw auditError;
  return { termsVersion: data.terms_version, consentedAt: data.consented_at };
}
