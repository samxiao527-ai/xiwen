import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import {
  getTrainingConsentStatus,
  recordTrainingConsent,
  TrainingConsentVersionError,
} from '@/lib/account/training-consent';

interface Row { terms_version: string; consented_at: string }

function fakeAdmin(initial: Record<string, Row> = {}) {
  const rows: Record<string, Row> = { ...initial };
  const audits: Array<Record<string, unknown>> = [];
  const admin = {
    from(table: string) {
      if (table === 'account_audit_log') {
        return {
          insert: async (row: Record<string, unknown>) => {
            audits.push(row);
            return { error: null };
          },
        };
      }
      if (table !== 'training_consent_records') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: (_column: string, userId: string) => ({
            maybeSingle: async () => ({ data: rows[userId] ?? null, error: null }),
          }),
        }),
        upsert: (row: Row & { user_id: string }) => {
          rows[row.user_id] = { terms_version: row.terms_version, consented_at: row.consented_at };
          return {
            select: () => ({
              single: async () => ({ data: rows[row.user_id], error: null }),
            }),
          };
        },
      };
    },
  };
  return { admin: admin as unknown as SupabaseClient, rows, audits };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('数据训练条款同意记录', () => {
  it('没有记录时返回未同意当前版本', async () => {
    const { admin } = fakeAdmin();
    const status = await getTrainingConsentStatus(admin, 'user-1');
    expect(status).toEqual({ currentVersion: CURRENT_TRAINING_TERMS_VERSION, consent: null, upToDate: false });
  });

  it('旧版本记录不算已同意当前版本', async () => {
    const { admin } = fakeAdmin({ 'user-1': { terms_version: '2026-12-06', consented_at: '2026-12-06T00:00:00.000Z' } });
    const status = await getTrainingConsentStatus(admin, 'user-1');
    expect(status.upToDate).toBe(false);
    expect(status.consent?.termsVersion).toBe('2026-12-06');
  });

  it('拒绝非当前版本的同意且不写库', async () => {
    const { admin, rows, audits } = fakeAdmin();
    await expect(recordTrainingConsent(admin, 'user-1', '1999-01-01')).rejects.toBeInstanceOf(TrainingConsentVersionError);
    expect(rows).toEqual({});
    expect(audits).toEqual([]);
  });

  it('记录当前版本、服务端同意时间与审计日志', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T03:04:05.000Z'));
    const { admin, rows, audits } = fakeAdmin();
    const consent = await recordTrainingConsent(admin, 'user-1', CURRENT_TRAINING_TERMS_VERSION);
    expect(consent).toEqual({ termsVersion: CURRENT_TRAINING_TERMS_VERSION, consentedAt: '2026-12-29T03:04:05.000Z' });
    expect(rows['user-1']).toEqual({ terms_version: CURRENT_TRAINING_TERMS_VERSION, consented_at: '2026-12-29T03:04:05.000Z' });
    expect(audits).toEqual([{
      user_id: 'user-1',
      action: 'training_consent_recorded',
      detail: { termsVersion: CURRENT_TRAINING_TERMS_VERSION },
    }]);
    const status = await getTrainingConsentStatus(admin, 'user-1');
    expect(status.upToDate).toBe(true);
  });

  it('同一版本重复同意保持首次同意时间且不重复写审计', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T03:04:05.000Z'));
    const { admin, audits } = fakeAdmin();
    const first = await recordTrainingConsent(admin, 'user-1', CURRENT_TRAINING_TERMS_VERSION);
    vi.setSystemTime(new Date('2026-12-30T08:00:00.000Z'));
    const again = await recordTrainingConsent(admin, 'user-1', CURRENT_TRAINING_TERMS_VERSION);
    expect(again.consentedAt).toBe(first.consentedAt);
    expect(audits).toHaveLength(1);
  });

  it('从旧版本升级同意时刷新同意时间', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T03:04:05.000Z'));
    const old = '2026-12-06T00:00:00.000Z';
    const { admin, rows } = fakeAdmin({ 'user-1': { terms_version: '2026-12-06', consented_at: old } });
    const consent = await recordTrainingConsent(admin, 'user-1', CURRENT_TRAINING_TERMS_VERSION);
    expect(consent.consentedAt).toBe('2026-12-29T03:04:05.000Z');
    expect(consent.consentedAt).not.toBe(old);
    expect(rows['user-1']?.terms_version).toBe(CURRENT_TRAINING_TERMS_VERSION);
  });
});
