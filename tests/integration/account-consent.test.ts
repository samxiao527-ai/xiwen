import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);

const { authState } = vi.hoisted(() => ({ authState: { userId: '' as string, email: '' as string } }));
vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: () => (authState.userId
      ? Promise.resolve({ id: authState.userId, email: authState.email })
      : Promise.reject(new UnauthorizedError())),
  };
});

import { GET as consentRoute, POST as recordConsentRoute } from '@/app/api/account/consent/route';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;

const post = (path: string, body?: unknown) => new Request(`http://localhost${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

describe.skipIf(!enabled)('账号条款同意记录 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const first = await admin.auth.admin.createUser({ email: `consent-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    authState.userId = userId;
    authState.email = first.data.user.email!;
    const second = await admin.auth.admin.createUser({ email: `consent-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId).catch(() => undefined);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId).catch(() => undefined);
  });

  it('未登录查询与记录同意一律 401', async () => {
    authState.userId = '';
    expect((await consentRoute()).status).toBe(401);
    expect((await recordConsentRoute(post('/api/account/consent', { termsVersion: CURRENT_TERMS_VERSION }))).status).toBe(401);
    authState.userId = userId;
  });

  it('未记录过时查询返回当前版本与空同意', async () => {
    const response = await consentRoute();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.currentVersion).toBe(CURRENT_TERMS_VERSION);
    expect(body.consent).toBeNull();
    expect(body.upToDate).toBe(false);
  });

  it('版本不符的同意记录被拒绝且不写库', async () => {
    const response = await recordConsentRoute(post('/api/account/consent', { termsVersion: '1999-01-01' }));
    expect(response.status).toBe(400);
    const { data } = await admin.from('consent_records').select('user_id').eq('user_id', userId);
    expect(data).toEqual([]);
  });

  it('记录同意后保存版本与时间，重复记录保持首次同意时间', async () => {
    const first = await recordConsentRoute(post('/api/account/consent', { termsVersion: CURRENT_TERMS_VERSION }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.consent.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(firstBody.consent.consentedAt).toBeTruthy();

    const again = await recordConsentRoute(post('/api/account/consent', { termsVersion: CURRENT_TERMS_VERSION }));
    expect(again.status).toBe(200);
    const againBody = await again.json();
    expect(againBody.consent.consentedAt).toBe(firstBody.consent.consentedAt);

    const status = await (await consentRoute()).json();
    expect(status.upToDate).toBe(true);
    expect(status.consent.termsVersion).toBe(CURRENT_TERMS_VERSION);
  });

  it('同意记录按用户隔离，他人记录互不影响', async () => {
    const { data } = await admin.from('consent_records').select('user_id').eq('user_id', otherUserId);
    expect(data).toEqual([]);
    const status = await (await consentRoute()).json();
    expect(status.consent).not.toBeNull();
  });
});
