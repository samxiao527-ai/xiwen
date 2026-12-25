import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

// 控制 admin / server 客户端的假实现行为，全部断言基于这些记录。
const state = vi.hoisted(() => ({
  users: [] as Array<{ id: string; email: string }>,
  listError: null as unknown,
  createError: null as unknown,
  signInError: null as unknown,
  listCalls: 0,
  createdWith: [] as Array<{ email: string; password: string; email_confirm?: boolean }>,
  signedInWith: [] as Array<{ email: string; password: string }>,
  signedInUserId: 'signed-in-user-id',
}));

vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    auth: {
      admin: {
        listUsers: async () => {
          state.listCalls += 1;
          if (state.listError) return { data: null, error: state.listError };
          return { data: { users: state.users }, error: null };
        },
        createUser: async (params: { email: string; password: string; email_confirm?: boolean }) => {
          state.createdWith.push(params);
          if (state.createError) return { data: null, error: state.createError };
          const user = { id: 'created-user-id', email: params.email };
          state.users.push(user);
          return { data: { user }, error: null };
        },
      },
    },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      signInWithPassword: async (creds: { email: string; password: string }) => {
        state.signedInWith.push(creds);
        if (state.signInError) return { data: { user: null, session: null }, error: state.signInError };
        return { data: { user: { id: state.signedInUserId, email: creds.email }, session: { access_token: 'at' } }, error: null };
      },
    },
  }),
}));

import {
  AUTH_BYPASS_DEFAULT_EMAIL,
  AUTH_BYPASS_DEFAULT_PASSWORD,
  attemptAuthBypass,
  ensureAuthBypassUser,
  getAuthBypassCredentials,
  isAuthBypassHost,
  isLocalBypassHost,
  signInAuthBypassUser,
} from '@/lib/auth-bypass';

const ENV_KEYS = ['NODE_ENV', 'AUTH_BYPASS', 'AUTH_BYPASS_EMAIL', 'AUTH_BYPASS_PASSWORD'] as const;

let savedEnv: Record<(typeof ENV_KEYS)[number], string | undefined>;

beforeEach(() => {
  savedEnv = {} as Record<(typeof ENV_KEYS)[number], string | undefined>;
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  state.users = [];
  state.listError = null;
  state.createError = null;
  state.signInError = null;
  state.listCalls = 0;
  state.createdWith = [];
  state.signedInWith = [];
  process.env.AUTH_BYPASS = '1';
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('主机门槛 isLocalBypassHost（纯函数，与环境变量无关）', () => {
  it.each(['127.0.0.1', '127.0.0.1:3000', 'localhost', 'localhost:3000', 'LOCALHOST:3210', ' 127.0.0.1:3000 '])(
    '放行本机回环地址 %s',
    (host) => {
      expect(isLocalBypassHost(host)).toBe(true);
    },
  );

  it.each([
    'example.com',
    'localhost.evil.com',
    'notlocalhost',
    '127.0.0.1.nip.io',
    'localhost:abc',
    'localhost:3000:extra',
    '127.0.0.1:',
    '[::1]',
    '[::1]:3000',
    '0.0.0.0',
    '192.168.1.1',
    '',
  ])('拒绝非本机回环地址 %s', (host) => {
    expect(isLocalBypassHost(host)).toBe(false);
  });

  it('拒绝缺失的 Host', () => {
    expect(isLocalBypassHost(null)).toBe(false);
    expect(isLocalBypassHost(undefined)).toBe(false);
  });
});

describe('环境 + 主机联合门槛 isAuthBypassHost', () => {
  it('AUTH_BYPASS=1 且本机 host 时生效', () => {
    expect(isAuthBypassHost('127.0.0.1:3000')).toBe(true);
    expect(isAuthBypassHost('localhost')).toBe(true);
  });

  it('AUTH_BYPASS 未开启或取值不是 1 时完全不生效', () => {
    for (const value of [undefined, '', '0', 'true', 'yes', '2']) {
      if (value === undefined) delete process.env.AUTH_BYPASS;
      else process.env.AUTH_BYPASS = value;
      expect(isAuthBypassHost('localhost:3000')).toBe(false);
      expect(isAuthBypassHost('127.0.0.1')).toBe(false);
    }
  });

  it('AUTH_BYPASS=1 但远程 host 不生效', () => {
    for (const host of ['example.com', 'localhost.evil.com', null, undefined]) {
      expect(isAuthBypassHost(host)).toBe(false);
    }
  });

  it('production 下即使 AUTH_BYPASS=1 且 host 为 localhost 也不生效', () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_BYPASS = '1';
    expect(isAuthBypassHost('localhost')).toBe(false);
    expect(isAuthBypassHost('127.0.0.1:3000')).toBe(false);
  });
});

describe('固定演示账号凭证 getAuthBypassCredentials', () => {
  it('默认邮箱清晰标记为本地开发用户，默认密码非空', () => {
    const { email, password } = getAuthBypassCredentials();
    expect(email).toBe(AUTH_BYPASS_DEFAULT_EMAIL);
    expect(email).toContain('localhost');
    expect(email).toContain('dev-bypass');
    expect(password).toBe(AUTH_BYPASS_DEFAULT_PASSWORD);
    expect(password.length).toBeGreaterThan(0);
  });

  it('支持 AUTH_BYPASS_EMAIL / AUTH_BYPASS_PASSWORD 覆盖', () => {
    process.env.AUTH_BYPASS_EMAIL = 'dev-bypass-custom@localhost';
    process.env.AUTH_BYPASS_PASSWORD = 'custom-local-password';
    expect(getAuthBypassCredentials()).toEqual({
      email: 'dev-bypass-custom@localhost',
      password: 'custom-local-password',
    });
  });
});

describe('ensureAuthBypassUser 创建或复用固定账号', () => {
  it('未开启 AUTH_BYPASS 时返回 null 且不触碰服务端', async () => {
    delete process.env.AUTH_BYPASS;
    expect(await ensureAuthBypassUser()).toBeNull();
    expect(state.listCalls).toBe(0);
  });

  it('production 下直接调用也返回 null 且不触碰服务端', async () => {
    process.env.NODE_ENV = 'production';
    expect(await ensureAuthBypassUser()).toBeNull();
    expect(state.listCalls).toBe(0);
    expect(state.createdWith).toEqual([]);
  });

  it('账号不存在时创建：email_confirm 立即确认、使用覆盖凭证', async () => {
    process.env.AUTH_BYPASS_EMAIL = 'dev-bypass-new@localhost';
    process.env.AUTH_BYPASS_PASSWORD = 'new-local-password';
    const user = (await ensureAuthBypassUser()) as User;
    expect(user.id).toBe('created-user-id');
    expect(user.email).toBe('dev-bypass-new@localhost');
    expect(state.createdWith).toEqual([
      { email: 'dev-bypass-new@localhost', password: 'new-local-password', email_confirm: true },
    ]);
  });

  it('账号已存在时复用同一用户，不重复创建', async () => {
    state.users = [{ id: 'existing-id', email: AUTH_BYPASS_DEFAULT_EMAIL }];
    const user = (await ensureAuthBypassUser()) as User;
    expect(user.id).toBe('existing-id');
    expect(state.createdWith).toEqual([]);
  });

  it('邮箱匹配忽略大小写，避免大小写变体造成重复账号', async () => {
    state.users = [{ id: 'existing-id', email: 'Dev-Bypass@LOCALHOST' }];
    process.env.AUTH_BYPASS_EMAIL = 'dev-bypass@localhost';
    const user = (await ensureAuthBypassUser()) as User;
    expect(user.id).toBe('existing-id');
    expect(state.createdWith).toEqual([]);
  });

  it('列用户失败时返回 null', async () => {
    state.listError = new Error('list failed');
    expect(await ensureAuthBypassUser()).toBeNull();
    expect(state.createdWith).toEqual([]);
  });

  it('创建失败时返回 null', async () => {
    state.createError = new Error('create failed');
    expect(await ensureAuthBypassUser()).toBeNull();
  });
});

describe('signInAuthBypassUser 服务端密码登录', () => {
  it('未开启 AUTH_BYPASS 时返回 null 且不登录', async () => {
    delete process.env.AUTH_BYPASS;
    expect(await signInAuthBypassUser()).toBeNull();
    expect(state.signedInWith).toEqual([]);
  });

  it('production 下直接调用也返回 null 且不登录', async () => {
    process.env.NODE_ENV = 'production';
    expect(await signInAuthBypassUser()).toBeNull();
    expect(state.signedInWith).toEqual([]);
  });

  it('成功时以固定账号密码登录并返回该用户', async () => {
    process.env.AUTH_BYPASS_EMAIL = 'dev-bypass-signin@localhost';
    process.env.AUTH_BYPASS_PASSWORD = 'signin-password';
    const user = (await signInAuthBypassUser()) as User;
    expect(user.id).toBe(state.signedInUserId);
    expect(user.email).toBe('dev-bypass-signin@localhost');
    expect(state.signedInWith).toEqual([{ email: 'dev-bypass-signin@localhost', password: 'signin-password' }]);
  });

  it('登录失败返回 null（不静默绕过）', async () => {
    state.signInError = new Error('invalid login credentials');
    expect(await signInAuthBypassUser()).toBeNull();
    expect(state.signedInWith).toEqual([{ email: AUTH_BYPASS_DEFAULT_EMAIL, password: AUTH_BYPASS_DEFAULT_PASSWORD }]);
  });
});

describe('attemptAuthBypass 完整旁路（供 /auth/dev-bypass 路由使用）', () => {
  it('只接受 host 参数，无法通过 URL 参数指定登录身份', () => {
    // 类型层面即不接收任何用户输入；此处确认导出函数的参数形态。
    expect(attemptAuthBypass.length).toBe(1);
  });

  it('host 不允许时不触碰 Supabase 且返回 null', async () => {
    expect(await attemptAuthBypass('example.com')).toBeNull();
    expect(await attemptAuthBypass(null)).toBeNull();
    expect(state.listCalls).toBe(0);
    expect(state.createdWith).toEqual([]);
    expect(state.signedInWith).toEqual([]);
  });

  it('未开启 AUTH_BYPASS 时返回 null 且不触碰 Supabase', async () => {
    delete process.env.AUTH_BYPASS;
    expect(await attemptAuthBypass('127.0.0.1:3000')).toBeNull();
    expect(state.listCalls).toBe(0);
    expect(state.signedInWith).toEqual([]);
  });

  it('host 允许时创建账号并完成服务端登录，返回会话用户', async () => {
    const user = (await attemptAuthBypass('localhost:3000')) as User;
    expect(user.id).toBe(state.signedInUserId);
    expect(state.createdWith).toHaveLength(1);
    expect(state.signedInWith).toHaveLength(1);
  });

  it('账号已存在时复用，不重复创建', async () => {
    state.users = [{ id: 'existing-id', email: AUTH_BYPASS_DEFAULT_EMAIL }];
    const user = (await attemptAuthBypass('127.0.0.1')) as User;
    expect(user.id).toBe(state.signedInUserId);
    expect(state.createdWith).toEqual([]);
  });

  it('创建失败返回 null，不进入登录', async () => {
    state.createError = new Error('create failed');
    expect(await attemptAuthBypass('localhost')).toBeNull();
    expect(state.signedInWith).toEqual([]);
  });

  it('登录失败返回 null，不静默绕过', async () => {
    state.signInError = new Error('invalid login credentials');
    expect(await attemptAuthBypass('localhost')).toBeNull();
    expect(state.createdWith).toHaveLength(1);
  });
});
