import type { Metadata } from 'next';
import { ResetPasswordPanel } from '@/components/reset-password-panel';
import { safeNext } from '@/lib/auth/auth-contract';

export const metadata: Metadata = { title: '重设密码' };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="login-page reset-password-page shell" id="content" tabIndex={-1}>
      <ResetPasswordPanel next={safeNext(next)} />
    </main>
  );
}
