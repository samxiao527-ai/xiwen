'use client';

import { useState } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusMessage } from '@/components/ui/status-message';

interface PasswordResponse { next?: string; message?: string }

export function ResetPasswordPanel({ next = '/chat' }: { next?: string }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmation) {
      setMismatch(true);
      return;
    }
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/auth/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ password, next }),
      });
      const data = await response.json().catch(() => null) as PasswordResponse | null;
      if (!response.ok) {
        setError(data?.message ?? '重设链接无效或已过期，请重新发送密码恢复邮件。');
        setPassword('');
        setConfirmation('');
        return;
      }
      setPassword('');
      setConfirmation('');
      window.location.assign(data?.next ?? '/chat');
    } catch {
      setError('网络连接失败，请稍后重试。');
      setPassword('');
      setConfirmation('');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="auth-panel auth-reset-panel" aria-labelledby="reset-heading">
      <div className="auth-intro">
        <p className="auth-kicker"><LockKeyhole size={15} aria-hidden="true" />账户安全</p>
        <h1 id="reset-heading">设置一个新密码</h1>
        <p className="auth-lede">新密码保存后，即可回到作文、详细报告与学习答疑。</p>
      </div>
      <div className="auth-form-wrap">
        <div className="auth-form-heading"><h2>重设密码</h2><span>使用 10–72 位字符，不要与其他网站共用密码。</span></div>
        <form className="login-form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="new-password">新密码</label>
            <div className="input-with-icon"><LockKeyhole size={18} aria-hidden="true" /><input
              id="new-password" name="newPassword" type="password" autoComplete="new-password"
              minLength={10} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)}
            /></div>
          </div>
          <div className="field">
            <label htmlFor="confirm-new-password">确认新密码</label>
            <div className="input-with-icon"><LockKeyhole size={18} aria-hidden="true" /><input
              id="confirm-new-password" name="confirmNewPassword" type="password" autoComplete="new-password"
              minLength={10} maxLength={72} required value={confirmation}
              aria-invalid={mismatch} aria-describedby={mismatch ? 'reset-password-mismatch' : undefined}
              onChange={(event) => { setConfirmation(event.target.value); setMismatch(false); }}
            /></div>
            {mismatch ? <span className="field-error" id="reset-password-mismatch">两次输入的密码不一致。</span> : null}
          </div>
          <Button type="submit" disabled={pending}>{pending ? '正在保存…' : '保存新密码'}<ArrowRight size={17} aria-hidden="true" /></Button>
        </form>
        <div className="auth-secondary-actions"><a className="auth-text-button" href="/login">返回登录</a></div>
        {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      </div>
    </section>
  );
}
