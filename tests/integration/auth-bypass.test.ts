import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// 内联本地 Supabase 配置（supabase CLI 本地开发公开默认值，仅对 127.0.0.1:54321 本地实例有效），
// 不读写任何 .env* 文件；本地实例不可达时测试失败而不是跳过。
const SUPABASE_URL = 'http://127.0.0.1:54321';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

// 模拟浏览器 cookie 存储：每个 Map 实例代表一个独立浏览器。
const jars = vi.hoisted(() => ({ current: new Map<string, string>() }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [...jars.current.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      jars.current.set(name, value);
    },
  }),
}));

import {
  AUTH_BYPASS_DEFAULT_EMAIL,
  attemptAuthBypass,
  ensureAuthBypassUser,
  isAuthBypassHost,
  signInAuthBypassUser,
} from '@/lib/auth-bypass';

const ENV_KEYS = [
  'AUTH_BYPASS',
  'AUTH_BYPASS_EMAIL',
  'AUTH_BYPASS_PASSWORD',
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'COZE_SUPABASE_URL',
  'COZE_SUPABASE_ANON_KEY',
  'COZE_SUPABASE_SERVICE_ROLE_KEY',
] as const;

let savedEnv: Record<(typeof ENV_KEYS)[number], string | undefined>;
let admin: SupabaseClient;

async function deleteUserByEmail(email: string) {
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const found = data.users.filter((user) => user.email?.toLowerCase() === email.toLowerCase());
  for (const user of found) await admin.auth.admin.deleteUser(user.id);
}

async function countUsersByEmail(email: string) {
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  return data.users.filter((user) => user.email?.toLowerCase() === email.toLowerCase()).length;
}

beforeAll(async () => {
  savedEnv = {} as Record<(typeof ENV_KEYS)[number], string | undefined>;
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_ROLE_KEY;
  process.env.AUTH_BYPASS = '1';

  admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  await deleteUserByEmail(AUTH_BYPASS_DEFAULT_EMAIL);
  await deleteUserByEmail('dev-bypass-custom@localhost');
});

afterAll(async () => {
  await deleteUserByEmail(AUTH_BYPASS_DEFAULT_EMAIL);
  await deleteUserByEmail('dev-bypass-custom@localhost');
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('免登录旁路（真实本地 Supabase 集成）', () => {
  it('未开启 AUTH_BYPASS 时所有入口返回 null', async () => {
    delete process.env.AUTH_BYPASS;
    expect(isAuthBypassHost('127.0.0.1:3000')).toBe(false);
    expect(await attemptAuthBypass('127.0.0.1:3000')).toBeNull();
    expect(await ensureAuthBypassUser()).toBeNull();
    expect(await signInAuthBypassUser()).toBeNull();
    process.env.AUTH_BYPASS = '1';
  });

  it('主机门槛：仅 127.0.0.1 / localhost（含端口）放行', () => {
    expect(isAuthBypassHost('127.0.0.1')).toBe(true);
    expect(isAuthBypassHost('127.0.0.1:3000')).toBe(true);
    expect(isAuthBypassHost('localhost')).toBe(true);
    expect(isAuthBypassHost('localhost:3000')).toBe(true);
    expect(isAuthBypassHost('example.com')).toBe(false);
    expect(isAuthBypassHost('localhost.evil.com')).toBe(false);
    expect(isAuthBypassHost('[::1]:3000')).toBe(false);
    expect(isAuthBypassHost(null)).toBe(false);
  });

  it('首次调用创建固定演示用户，再次调用复用同一用户（不重复创建）', async () => {
    const first = await ensureAuthBypassUser();
    expect(first).not.toBeNull();
    expect(first!.email).toBe(AUTH_BYPASS_DEFAULT_EMAIL);

    const second = await ensureAuthBypassUser();
    expect(second).not.toBeNull();
    expect(second!.id).toBe(first!.id);
    expect(await countUsersByEmail(AUTH_BYPASS_DEFAULT_EMAIL)).toBe(1);
  });

  it('AUTH_BYPASS_EMAIL/PASSWORD 覆盖生效且可复用', async () => {
    process.env.AUTH_BYPASS_EMAIL = 'dev-bypass-custom@localhost';
    process.env.AUTH_BYPASS_PASSWORD = 'custom-local-password';
    const first = await ensureAuthBypassUser();
    expect(first!.email).toBe('dev-bypass-custom@localhost');
    const second = await ensureAuthBypassUser();
    expect(second!.id).toBe(first!.id);
    expect(await countUsersByEmail('dev-bypass-custom@localhost')).toBe(1);
    delete process.env.AUTH_BYPASS_EMAIL;
    delete process.env.AUTH_BYPASS_PASSWORD;
  });

  it('服务端登录成功：Supabase 会话 cookie 写入浏览器存储且会话可见', async () => {
    jars.current = new Map<string, string>();
    const user = await signInAuthBypassUser();
    expect(user).not.toBeNull();
    expect(user!.email).toBe(AUTH_BYPASS_DEFAULT_EMAIL);

    const cookieNames = [...jars.current.keys()];
    const sessionCookie = cookieNames.find((name) => /^sb-.+-auth-token/.test(name));
    expect(sessionCookie).toBeDefined();
    const raw = jars.current.get(sessionCookie!)!;
    // 新版 @supabase/ssr 以 base64-<base64(JSON)> 存储会话，兼容旧版纯 JSON。
    const decoded = raw.startsWith('base64-') ? Buffer.from(raw.slice('base64-'.length), 'base64').toString('utf8') : raw;
    const payload = JSON.parse(decoded) as { access_token?: string; refresh_token?: string };
    expect(payload.access_token).toBeTruthy();
    expect(payload.refresh_token).toBeTruthy();

    // 另一个携带这些 cookie 的客户端（模拟同浏览器的后续请求）能取到同一用户。
    const browser = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data: sessionData, error: sessionError } = await browser.auth.setSession({
      access_token: payload.access_token!,
      refresh_token: payload.refresh_token!,
    });
    expect(sessionError).toBeNull();
    const { data: userData, error: userError } = await browser.auth.getUser();
    expect(userError).toBeNull();
    expect(userData.user!.id).toBe(user!.id);
    expect(sessionData.session).not.toBeNull();
  });

  it('权限隔离：会话只存在于写入它的浏览器存储，匿名客户端看不到', async () => {
    jars.current = new Map<string, string>();
    const user = await signInAuthBypassUser();
    expect(user).not.toBeNull();

    // 另一个没有任何 cookie 的浏览器（匿名）无法看到该会话。
    const anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data } = await anonymous.auth.getUser();
    expect(data.user).toBeNull();

    // 退出（清空存储）后原浏览器同样失去会话。
    jars.current.clear();
    const signedOut = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data: afterSignOut } = await signedOut.auth.getUser();
    expect(afterSignOut.user).toBeNull();
  });

  it('登录失败（密码不匹配）返回 null，不写入任何会话 cookie', async () => {
    process.env.AUTH_BYPASS_PASSWORD = 'not-the-real-password';
    jars.current = new Map<string, string>();
    const user = await signInAuthBypassUser();
    expect(user).toBeNull();
    expect(jars.current.size).toBe(0);
    delete process.env.AUTH_BYPASS_PASSWORD;
  });

  it('远程 host 即使开启 AUTH_BYPASS 也完全失效', async () => {
    expect(await attemptAuthBypass('example.com')).toBeNull();
    expect(await attemptAuthBypass('https://localhost.evil.com')).toBeNull();
    expect(await attemptAuthBypass(null)).toBeNull();
  });

  it('attemptAuthBypass 端到端：本机 host 创建/复用并返回会话用户', async () => {
    jars.current = new Map<string, string>();
    const user = await attemptAuthBypass('127.0.0.1:3000');
    expect(user).not.toBeNull();
    expect(user!.email).toBe(AUTH_BYPASS_DEFAULT_EMAIL);
    expect(jars.current.size).toBeGreaterThan(0);
  });
});
