import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { AuthPanel } from '@/components/auth-panel';
import { LexoraLogo } from '@/components/brand';
import { getCurrentUser } from '@/lib/auth';
import { AUTH_BYPASS_ERROR_PARAM } from '@/lib/auth-bypass';
import { safeNext } from '@/lib/auth/auth-contract';
import { getSupabasePublicEnvOrNull } from '@/lib/supabase/env';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '登录' };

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
    <main className="login-page login-route" id="content" tabIndex={-1}>
      <header className="login-topbar">
        <Link className="login-topbar__brand" href="/" aria-label="返回析文首页">
          <LexoraLogo />
        </Link>
        <span className="login-topbar__divider" aria-hidden="true" />
        <span className="login-topbar__product">析文</span>
        <span className="login-topbar__course">IB 中文 A</span>
      </header>

      <section className="login-stage">
        <aside className="login-brand" aria-label="析文品牌介绍">
          <div className="login-brand__copy">
            <h1>让每一句反馈<br /><span>都有依据</span></h1>
            <p className="login-brand__intro">为 IB 中文 A 语言与文学 Paper 1 / Paper 2 提供 AI 批改、原文证据与修改建议。</p>
          </div>
        </aside>

        <div className="login-main">
          <AuthPanel authMessage={authMessage} next={destination} configured={getSupabasePublicEnvOrNull() !== null} initialView={view === 'register' ? 'register' : 'login'} />
        </div>
      </section>

      <footer className="login-footer">
        <span>© 2026 北京析文科技有限公司</span>
        <nav aria-label="法律与隐私">
          <Link href="/privacy">隐私政策</Link>
          <Link href="/terms">服务条款</Link>
        </nav>
      </footer>
    </main>
  );
}
