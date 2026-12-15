import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  url: undefined as string | undefined,
  key: undefined as string | undefined,
}));

vi.mock('@supabase/ssr', () => ({
  createBrowserClient: (url: string, key: string) => {
    captured.url = url;
    captured.key = key;
    return { kind: 'browser' };
  },
  createServerClient: (url: string, key: string) => {
    captured.url = url;
    captured.key = key;
    return {
      kind: 'server',
      auth: { getUser: async () => ({ data: { user: { id: 'fake-user' } } }) },
    };
  },
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (url: string, key: string) => {
    captured.url = url;
    captured.key = key;
    return { kind: 'admin' };
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [],
    set: () => {},
  }),
}));

vi.mock('next/server', () => ({
  NextResponse: {
    next: () => ({ kind: 'response', cookies: { set: () => {} } }),
    redirect: (url: unknown) => ({ kind: 'redirect', url }),
  },
}));

import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { getSupabaseAdminEnv, getSupabasePublicEnv } from '@/lib/supabase/env';
import { updateSession } from '@/lib/supabase/proxy';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const ENV_KEYS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'COZE_SUPABASE_URL',
  'COZE_SUPABASE_ANON_KEY',
  'COZE_SUPABASE_SERVICE_ROLE_KEY',
] as const;

const STANDARD_URL = 'https://standard.example.supabase.co';
const STANDARD_ANON = 'standard-anon-key';
const STANDARD_SERVICE = 'standard-service-key';
const COZE_URL = 'https://coze.example.supabase.co';
const COZE_ANON = 'coze-anon-key';
const COZE_SERVICE = 'coze-service-key';

let savedEnv: Record<(typeof ENV_KEYS)[number], string | undefined>;

beforeEach(() => {
  savedEnv = { } as Record<(typeof ENV_KEYS)[number], string | undefined>;
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  captured.url = undefined;
  captured.key = undefined;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('Supabase 环境变量 COZE_SUPABASE_* 回退', () => {
  it('标准公共变量缺失时，browser 客户端回退到 COZE_SUPABASE_*', () => {
    process.env.COZE_SUPABASE_URL = COZE_URL;
    process.env.COZE_SUPABASE_ANON_KEY = COZE_ANON;

    createSupabaseBrowserClient();

    expect(captured.url).toBe(COZE_URL);
    expect(captured.key).toBe(COZE_ANON);
  });

  it('标准公共变量缺失时，server 客户端回退到 COZE_SUPABASE_*', async () => {
    process.env.COZE_SUPABASE_URL = COZE_URL;
    process.env.COZE_SUPABASE_ANON_KEY = COZE_ANON;

    await createSupabaseServerClient();

    expect(captured.url).toBe(COZE_URL);
    expect(captured.key).toBe(COZE_ANON);
  });

  it('标准公共变量缺失时，代理中间件回退到 COZE_SUPABASE_*', async () => {
    process.env.COZE_SUPABASE_URL = COZE_URL;
    process.env.COZE_SUPABASE_ANON_KEY = COZE_ANON;
    const fakeRequest = {
      cookies: { getAll: () => [], set: () => {} },
      nextUrl: new URL('http://localhost/dashboard'),
    };

    await updateSession(fakeRequest as never);

    expect(captured.url).toBe(COZE_URL);
    expect(captured.key).toBe(COZE_ANON);
  });

  it('标准服务端变量缺失时，admin 客户端回退到 COZE_SUPABASE_*', () => {
    process.env.COZE_SUPABASE_URL = COZE_URL;
    process.env.COZE_SUPABASE_SERVICE_ROLE_KEY = COZE_SERVICE;

    createSupabaseAdminClient();

    expect(captured.url).toBe(COZE_URL);
    expect(captured.key).toBe(COZE_SERVICE);
  });

  it('标准变量与 COZE 变量同时存在时，标准变量优先', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = STANDARD_URL;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = STANDARD_ANON;
    process.env.SUPABASE_SERVICE_ROLE_KEY = STANDARD_SERVICE;
    process.env.COZE_SUPABASE_URL = COZE_URL;
    process.env.COZE_SUPABASE_ANON_KEY = COZE_ANON;
    process.env.COZE_SUPABASE_SERVICE_ROLE_KEY = COZE_SERVICE;

    expect(getSupabasePublicEnv()).toEqual({ url: STANDARD_URL, anonKey: STANDARD_ANON });
    expect(getSupabaseAdminEnv()).toEqual({ url: STANDARD_URL, serviceRoleKey: STANDARD_SERVICE });

    createSupabaseBrowserClient();
    expect(captured.url).toBe(STANDARD_URL);
    expect(captured.key).toBe(STANDARD_ANON);

    createSupabaseAdminClient();
    expect(captured.url).toBe(STANDARD_URL);
    expect(captured.key).toBe(STANDARD_SERVICE);
  });

  it('公共变量完全缺失时抛出中文错误', () => {
    expect(() => createSupabaseBrowserClient()).toThrow('Supabase 公共环境变量未配置');
    expect(() => getSupabasePublicEnv()).toThrow('Supabase 公共环境变量未配置');
  });

  it('服务端密钥缺失时抛出中文错误', () => {
    process.env.COZE_SUPABASE_URL = COZE_URL;

    expect(() => createSupabaseAdminClient()).toThrow('Supabase 服务端环境变量未配置');
    expect(() => getSupabaseAdminEnv()).toThrow('Supabase 服务端环境变量未配置');
  });
});
