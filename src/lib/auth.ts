import 'server-only';
import type { User } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabasePublicEnvOrNull } from '@/lib/supabase/env';

export class UnauthorizedError extends Error {
  constructor() {
    super('请先登录');
    this.name = 'UnauthorizedError';
  }
}

export async function getCurrentUser(): Promise<User | null> {
  // 环境变量缺失（新环境/演示环境未配置）时按未登录处理，页面落到落地页而不是错误页。
  if (!getSupabasePublicEnvOrNull()) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user;
}

export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  return user;
}
