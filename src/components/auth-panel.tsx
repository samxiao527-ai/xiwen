'use client';

import { useState } from 'react';
import { ArrowRight, Check, LockKeyhole, Mail } from 'lucide-react';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';
import { safeNext as sanitizeNext } from '@/lib/auth/auth-contract';
import { Button } from '@/components/ui/button';
import { StatusMessage } from '@/components/ui/status-message';

type AuthView = 'login' | 'register' | 'recovery';
type AuthStatus = 'idle' | 'submitting' | 'resending' | 'success' | 'error';
interface AuthApiResponse { ok?: boolean; next?: string; message?: string; code?: string }

export function RegistrationSuccess({ next, busy, onResend }: { next: string; busy: boolean; onResend: () => void }) {
  return (
    <div className="registration-success" id="auth-form-region" role="tabpanel" aria-label="注册成功指引">
      <ol aria-label="注册后的验证步骤">
        <li>查收验证邮件并检查垃圾邮件。</li>
        <li>点击验证链接。</li>
        <li>验证后继续使用。</li>
      </ol>
      <button type="button" className="auth-text-button auth-resend-button" disabled={busy} onClick={onResend}>
        {busy ? '正在发送…' : '重新发送验证邮件'}
      </button>
      <a className="button button-primary" href={next}>验证后继续</a>
    </div>
  );
}

export function AuthPanel({ email, authMessage, next, configured = true, initialView = 'login' }: { email?: string; authMessage?: string; next?: string; configured?: boolean; initialView?: 'login' | 'register' }) {
  const [view, setView] = useState<AuthView>(initialView);
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [consentInvalid, setConsentInvalid] = useState(false);
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [status, setStatus] = useState<AuthStatus>('idle');
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [message, setMessage] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const safeNext = sanitizeNext(next);
  const busy = status === 'submitting' || status === 'resending';

  if (email) {
    return (
      <section className="auth-panel signed-in" aria-label="当前账号">
        <div><p className="auth-label">当前学习档案</p><p>{email}</p></div>
        <form action="/auth/signout" method="post"><Button variant="secondary" type="submit">退出</Button></form>
      </section>
    );
  }

  if (!configured) {
    return (
      <section className="auth-panel auth-panel-unconfigured" aria-labelledby="login-heading">
        <div className="auth-intro">
          <p className="auth-kicker"><LockKeyhole size={16} aria-hidden="true" />个人学习档案</p>
          <h1 id="login-heading">登录后保存你的学习轨迹</h1>
          <p>演示环境尚未配置 Supabase。请设置 NEXT_PUBLIC_SUPABASE_URL 与 NEXT_PUBLIC_SUPABASE_ANON_KEY 后重新启动；在此之前可以先查看样例报告。</p>
        </div>
      </section>
    );
  }

  function changeView(nextView: AuthView) {
    setView(nextView);
    setRegistrationComplete(false);
    setPassword('');
    setConfirmPassword('');
    setPasswordMismatch(false);
    setConsentInvalid(false);
    setStatus('idle');
    setMessage('');
    setErrorCode('');
  }

  function clearPasswords() {
    setPassword('');
    setConfirmPassword('');
  }

  function showError(data: AuthApiResponse | null, fallback = '认证服务暂时不可用，请稍后重试。') {
    clearPasswords();
    setErrorCode(data?.code ?? '');
    setMessage(data?.message ?? fallback);
    setStatus('error');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view === 'register' && password !== confirmPassword) {
      setPasswordMismatch(true);
      return;
    }
    if (view === 'register' && !consent) {
      setConsentInvalid(true);
      return;
    }
    setStatus('submitting');
    setMessage('');
    setErrorCode('');
    const endpoint = view === 'login' ? '/api/auth/login' : view === 'register' ? '/api/auth/register' : '/api/auth/recovery';
    const body = view === 'recovery'
      ? { email: emailInput.trim(), next: safeNext }
      : {
          email: emailInput.trim(), password, next: safeNext,
          ...(view === 'register' ? { consent: CURRENT_TERMS_VERSION } : {}),
        };
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => null) as AuthApiResponse | null;
      if (!response.ok) {
        showError(data);
        return;
      }
      if (view === 'login') {
        clearPasswords();
        window.location.assign(data?.next ?? '/chat');
        return;
      }
      clearPasswords();
      if (view === 'register') setRegistrationComplete(true);
      setMessage(data?.message ?? '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。');
      setStatus('success');
    } catch {
      showError(null, '网络连接失败，请稍后重试。');
    }
  }

  async function resendVerification() {
    setStatus('resending');
    setMessage('');
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ email: emailInput.trim(), next: safeNext, consent: CURRENT_TERMS_VERSION }),
      });
      const data = await response.json().catch(() => null) as AuthApiResponse | null;
      if (!response.ok) {
        showError(data);
        return;
      }
      setMessage(data?.message ?? '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。');
      setStatus('success');
    } catch {
      showError(null, '网络连接失败，请稍后重试。');
    }
  }

  const heading = view === 'login' ? '使用邮箱登录' : view === 'register' ? '创建学习档案' : '找回密码';
  const description = view === 'login'
    ? '输入邮箱和密码，继续你的学习。'
    : view === 'register'
      ? '设置密码并完成邮箱验证后，即可开始使用。'
      : '忘记密码，或既有账号首次设置密码，都可以从这里开始。';

  return (
    <section className="auth-panel" aria-labelledby="login-heading">
      <div className="auth-intro">
        <p className="auth-kicker"><LockKeyhole size={15} aria-hidden="true" />个人学习档案</p>
        <h1 id="login-heading">登录后保存你的学习轨迹</h1>
        <p className="auth-lede">详细报告权限由机构为试点账号开通；注册后仍可使用免费答疑并保留历史学习记录。</p>
        {authMessage ? <p className="auth-lede">{authMessage}</p> : null}
        <ul className="auth-benefits">
          <li><Check size={15} aria-hidden="true" />邮箱验证后安全登录</li>
          <li><Check size={15} aria-hidden="true" />作文与报告仅本人可见</li>
        </ul>
        <ul className="auth-trail" aria-label="登录后可继续查看的内容">
          <li><strong>作文与修改稿</strong><p>从原稿到修改稿，随时回看。</p></li>
          <li><strong>详细报告</strong><p>评分、批注与建议集中保存。</p></li>
          <li><strong>学习答疑</strong><p>带着作文与报告继续追问。</p></li>
        </ul>
      </div>
      <div className="auth-form-wrap">
        {view !== 'recovery' ? (
          <div className="auth-view-tabs" role="tablist" aria-label="登录或注册" onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              changeView(view === 'login' ? 'register' : 'login');
            }
          }}>
            <button type="button" role="tab" aria-selected={view === 'login'} aria-controls="auth-form-region" onClick={() => changeView('login')}>登录</button>
            <button type="button" role="tab" aria-selected={view === 'register'} aria-controls="auth-form-region" onClick={() => changeView('register')}>注册</button>
          </div>
        ) : null}
        <div className="auth-form-heading"><h2>{heading}</h2><span>{description}</span></div>
        {view === 'register' && registrationComplete ? (
          <RegistrationSuccess next={safeNext} busy={busy} onResend={() => void resendVerification()} />
        ) : (
        <form onSubmit={submit} className="login-form" id="auth-form-region" role="tabpanel" aria-label="账户认证">
          <div className="field">
            <label htmlFor="login-email">邮箱</label>
            <div className="input-with-icon">
              <Mail size={18} aria-hidden="true" />
              <input
                id="login-email" name="email" type="email" inputMode="email" autoComplete="username"
                autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="next" maxLength={254} required
                aria-invalid={emailInvalid} aria-describedby={emailInvalid ? 'login-email-error' : undefined}
                value={emailInput}
                onChange={(event) => {
                  setEmailInput(event.target.value);
                  if (event.target.validity.valid) setEmailInvalid(false);
                  if (status === 'error') setStatus('idle');
                }}
                onBlur={(event) => setEmailInvalid(!event.currentTarget.validity.valid)}
                onInvalid={() => setEmailInvalid(true)} placeholder="you@example.com"
              />
            </div>
            {emailInvalid ? <span className="field-error" id="login-email-error">请输入有效邮箱，例如 you@example.com。</span> : null}
          </div>
          {view !== 'recovery' ? (
            <div className="field">
              <label htmlFor="login-password">密码</label>
              {view === 'register' ? <span className="field-hint">10–72 位字符，请使用独特且不易猜测的密码</span> : null}
              <div className="input-with-icon">
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="login-password" name="password" type="password" autoComplete={view === 'register' ? 'new-password' : 'current-password'}
                  minLength={view === 'register' ? 10 : undefined} maxLength={72} required value={password}
                  onChange={(event) => { setPassword(event.target.value); if (status === 'error') setStatus('idle'); }}
                  placeholder={view === 'register' ? '设置登录密码' : '输入登录密码'}
                />
              </div>
            </div>
          ) : null}
          {view === 'register' ? (
            <>
              <div className="field">
                <label htmlFor="confirm-password">确认密码</label>
                <div className="input-with-icon">
                  <LockKeyhole size={18} aria-hidden="true" />
                  <input
                    id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password"
                    minLength={10} maxLength={72} required value={confirmPassword}
                    aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? 'confirm-password-error' : undefined}
                    onChange={(event) => { setConfirmPassword(event.target.value); setPasswordMismatch(false); }}
                    placeholder="再次输入密码"
                  />
                </div>
                {passwordMismatch ? <span className="field-error" id="confirm-password-error">两次输入的密码不一致。</span> : null}
              </div>
              <label className="consent-check" htmlFor="login-consent">
                <input
                  id="login-consent" name="consent" type="checkbox" aria-required="true"
                  aria-invalid={consentInvalid} aria-describedby={consentInvalid ? 'login-consent-error' : undefined}
                  checked={consent}
                  onChange={(event) => { setConsent(event.target.checked); if (event.target.checked) setConsentInvalid(false); }}
                />
                <span>我已阅读并同意<a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>和<a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a></span>
              </label>
              {consentInvalid ? <span className="field-error" id="login-consent-error">请先阅读并同意相关条款。</span> : null}
            </>
          ) : null}
          <Button type="submit" disabled={busy}>
            {status === 'submitting' ? '正在提交…' : view === 'login' ? '登录' : view === 'register' ? '注册并发送验证邮件' : '发送恢复邮件'}
            <ArrowRight size={17} aria-hidden="true" />
          </Button>
        </form>
        )}
        {view === 'login' ? (
          <div className="auth-secondary-actions">
            <button type="button" className="auth-text-button" onClick={() => changeView('recovery')}>忘记密码／首次设置密码</button>
          </div>
        ) : null}
        {view === 'recovery' ? (
          <div className="auth-secondary-actions"><button type="button" className="auth-text-button" onClick={() => changeView('login')}>返回登录</button></div>
        ) : null}
        <p className="auth-privacy">{view === 'recovery' ? '验证邮件中的链接仅用于本次密码重设，并会在短时间内失效。' : '密码只用于安全认证，不会保存在浏览器存储中。'}</p>
        {message && (status === 'success' || status === 'error') ? <StatusMessage tone={status === 'success' ? 'success' : 'error'}>{message}</StatusMessage> : null}
        {errorCode === 'EMAIL_NOT_CONFIRMED' ? (
          <button type="button" className="auth-text-button auth-resend-button" disabled={busy} onClick={resendVerification}>
            {status === 'resending' ? '正在发送…' : '重新发送验证邮件'}
          </button>
        ) : null}
      </div>
    </section>
  );
}
