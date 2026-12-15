import 'server-only';
import type { User } from '@supabase/supabase-js';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

// 仅本地开发使用的免登录旁路。默认完全关闭，仅当 AUTH_BYPASS=1 且请求 Host 为
// 127.0.0.1 / localhost（可含端口）时生效；生产环境与其他主机一律返回 null。
export const AUTH_BYPASS_DEFAULT_EMAIL = 'dev-bypass@localhost';
export const AUTH_BYPASS_DEFAULT_PASSWORD = 'dev-bypass-local-only';
// 登录失败后回跳独立登录页使用的 auth 参数，同时作为防重试循环守卫。
export const AUTH_BYPASS_ERROR_PARAM = 'bypass-error';

export function isAuthBypassEnabled(): boolean {
  return process.env.AUTH_BYPASS === '1';
}

export function isLocalBypassHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const value = host.trim().toLowerCase();
  const portIndex = value.lastIndexOf(':');
  let hostname = value;
  if (portIndex !== -1) {
    const port = value.slice(portIndex + 1);
    if (!/^\d+$/.test(port)) return false;
    hostname = value.slice(0, portIndex);
  }
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

export function isAuthBypassHost(host: string | null | undefined): boolean {
  return isAuthBypassEnabled() && isLocalBypassHost(host);
}

export function getAuthBypassCredentials(): { email: string; password: string } {
  return {
    email: process.env.AUTH_BYPASS_EMAIL ?? AUTH_BYPASS_DEFAULT_EMAIL,
    password: process.env.AUTH_BYPASS_PASSWORD ?? AUTH_BYPASS_DEFAULT_PASSWORD,
  };
}

// 创建或复用固定本地演示账号。失败（含未开启开关）一律返回 null。
export async function ensureAuthBypassUser(): Promise<User | null> {
  if (!isAuthBypassEnabled()) return null;
  try {
    const { email, password } = getAuthBypassCredentials();
    const admin = createSupabaseAdminClient();
    const { data: listed, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) return null;
    const existing = listed.users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
    if (existing) return existing;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createError || !created.user) return null;
    return created.user;
  } catch {
    return null;
  }
}

// 通过服务端 Supabase 客户端用密码登录，把会话写入当前浏览器 cookie。
// 只能在 Route Handler / Server Action 中真正写入 cookie；失败返回 null。
export async function signInAuthBypassUser(): Promise<User | null> {
  if (!isAuthBypassEnabled()) return null;
  try {
    const { email, password } = getAuthBypassCredentials();
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

// /auth/dev-bypass 路由使用：条件不满足或任何一步失败都返回 null，调用方回退到现有登录界面。
export async function attemptAuthBypass(host: string | null | undefined): Promise<User | null> {
  if (!isAuthBypassHost(host)) return null;
  const user = await ensureAuthBypassUser();
  if (!user) return null;
  return signInAuthBypassUser();
}
