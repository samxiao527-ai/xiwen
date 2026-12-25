import { redirect } from 'next/navigation';
import { AuthPanel } from '@/components/auth-panel';
import { getCurrentUser } from '@/lib/auth';
import { AUTH_BYPASS_ERROR_PARAM } from '@/lib/auth-bypass';
import { safeNext } from '@/lib/auth/auth-contract';
import { getSupabasePublicEnvOrNull } from '@/lib/supabase/env';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ auth?: string; next?: string; view?: string }> }) {
  const [{ auth, next, view }, user] = await Promise.all([searchParams, getCurrentUser()]);
  const destination = safeNext(next);
  if (user) redirect(destination);

  const authMessage = auth === 'required'
    ? '请先登录，再继续查看个人报告或提问。'
    : auth === 'invalid'
      ? '验证链接无效或已过期，请使用邮箱和密码登录，或重新发送邮件。'
      : auth === 'reset'
        ? '密码已更新，请使用新密码登录。'
        : auth === AUTH_BYPASS_ERROR_PARAM
          ? '本地免登录未生效，请使用邮箱登录。'
          : undefined;

  return (
    <main className="login-page shell" id="content" tabIndex={-1}>
      <AuthPanel authMessage={authMessage} next={destination} configured={getSupabasePublicEnvOrNull() !== null} initialView={view === 'register' ? 'register' : 'login'} />
    </main>
  );
}
