'use client';

import { useRef, useState } from 'react';
import { ArrowRight, CircleAlert, LockKeyhole } from 'lucide-react';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import { Button } from '@/components/ui/button';
import { StatusMessage } from '@/components/ui/status-message';

interface PasswordResponse { next?: string; message?: string; code?: string }

export function ResetPasswordPanel({ next = '/chat' }: { next?: string }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const [consentInvalid, setConsentInvalid] = useState(false);
  const consentRef = useRef<HTMLInputElement>(null);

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
        body: JSON.stringify({ password, next, ...(consent ? { trainingConsent: CURRENT_TRAINING_TERMS_VERSION } : {}) }),
      });
      const data = await response.json().catch(() => null) as PasswordResponse | null;
      if (!response.ok) {
        if (data?.code === 'CONSENT_REQUIRED') {
          // 已同意当前版本的老用户无需勾选；其余用户勾选后可直接重试，已输入的密码保留。
          setError('');
          setConsentInvalid(true);
          consentRef.current?.focus();
          return;
        }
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
          <div className="consent-check">
            <input
              ref={consentRef}
              id="reset-consent" name="trainingConsent" type="checkbox" disabled={pending}
              aria-invalid={consentInvalid} aria-describedby={consentInvalid ? 'reset-consent-error' : undefined}
              checked={consent}
              onChange={(event) => { setConsent(event.target.checked); if (event.target.checked) setConsentInvalid(false); }}
            />
            <span><label htmlFor="reset-consent">我已阅读并同意</label><a href="/terms/training" target="_blank" rel="noopener noreferrer">数据训练条款</a></span>
          </div>
          {consentInvalid ? (
            <span className="field-error field-error--consent" id="reset-consent-error">
              <CircleAlert size={14} strokeWidth={1.9} aria-hidden="true" />请先阅读并勾选同意《数据训练条款》，再继续。
            </span>
          ) : null}
          <Button type="submit" disabled={pending}>{pending ? '正在保存…' : '保存新密码'}<ArrowRight size={17} aria-hidden="true" /></Button>
        </form>
        <div className="auth-secondary-actions"><a className="auth-text-button" href="/login">返回登录</a></div>
        {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      </div>
    </section>
  );
}
