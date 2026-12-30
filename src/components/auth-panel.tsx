'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CircleAlert, Eye, EyeOff, Info, LoaderCircle, MailCheck } from 'lucide-react';
import { CURRENT_TERMS_VERSION, CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';
import { safeNext as sanitizeNext } from '@/lib/auth/auth-contract';
import { Button } from '@/components/ui/button';
import { StatusMessage } from '@/components/ui/status-message';

type AuthView = 'login' | 'register' | 'recovery';
type AuthStatus = 'idle' | 'submitting' | 'resending' | 'success' | 'error';
interface AuthApiResponse { ok?: boolean; next?: string; message?: string; code?: string }

const REMEMBERED_EMAIL_KEY = 'lexora.login.remembered-email';

function emailLooksValid(value: string) {
  const email = value.trim();
  return email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function RegistrationSuccess({ next, busy, onResend }: { next: string; busy: boolean; onResend: () => void }) {
  return (
    <div className="registration-success" id="auth-form-region" role="tabpanel" aria-label="注册成功指引">
      <div className="registration-success__heading">
        <span className="registration-success__icon" aria-hidden="true"><MailCheck size={20} strokeWidth={1.8} /></span>
        <h2>完成邮箱验证</h2>
      </div>
      <ol aria-label="注册后的验证步骤">
        <li>查收验证邮件并检查垃圾邮件。</li>
        <li>点击验证链接。</li>
        <li>验证后继续使用。</li>
      </ol>
      <a className="button button-primary registration-success__continue" href={next}>
        验证后继续
        <ArrowRight size={16} strokeWidth={1.8} aria-hidden="true" />
      </a>
      <button type="button" className="auth-text-button auth-resend-button" disabled={busy} aria-busy={busy} onClick={onResend}>
        {busy ? <><LoaderCircle className="login-spinner" size={16} aria-hidden="true" />正在发送…</> : '重新发送验证邮件'}
      </button>
    </div>
  );
}

export function AuthPanel({ email, authMessage, next, configured = true, initialView = 'login' }: { email?: string; authMessage?: string; next?: string; configured?: boolean; initialView?: 'login' | 'register' }) {
  const [view, setView] = useState<AuthView>(initialView);
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [consentInvalid, setConsentInvalid] = useState(false);
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [status, setStatus] = useState<AuthStatus>('idle');
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [message, setMessage] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);
  const safeNext = sanitizeNext(next);
  const busy = status === 'submitting' || status === 'resending';

  useEffect(() => {
    const restore = window.setTimeout(() => {
      try {
        const savedEmail = window.localStorage.getItem(REMEMBERED_EMAIL_KEY);
        if (savedEmail && emailLooksValid(savedEmail)) {
          setEmailInput(savedEmail);
          setRememberEmail(true);
        }
      } catch {
        // Storage can be unavailable in private browsing; the form still works without it.
      }
    }, 0);
    return () => window.clearTimeout(restore);
  }, []);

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
        <div className="lex-auth-card auth-message-card">
          <h2 id="login-heading" className="auth-heading">登录服务暂时不可用</h2>
          <p className="auth-notice">析文正在维护，暂时无法登录，请稍后重试。</p>
        </div>
      </section>
    );
  }

  function changeView(nextView: AuthView) {
    if (busy) return;
    setView(nextView);
    setRegistrationComplete(false);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setEmailInvalid(false);
    setPasswordError('');
    setPasswordMismatch(false);
    setConsent(false);
    setConsentInvalid(false);
    setStatus('idle');
    setMessage('');
    setErrorCode('');
  }

  function clearPasswords() {
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  function showError(data: AuthApiResponse | null, fallback = '认证服务暂时不可用，请稍后重试。') {
    clearPasswords();
    setPasswordError('');
    setPasswordMismatch(false);
    setErrorCode(data?.code ?? '');
    setMessage(data?.message ?? fallback);
    setStatus('error');
  }

  function saveRememberedEmail(remember: boolean, value: string) {
    try {
      if (remember) window.localStorage.setItem(REMEMBERED_EMAIL_KEY, value);
      else window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch {
      // Remembering the email is a convenience, never a requirement for signing in.
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const normalizedEmail = emailInput.trim();
    if (!emailLooksValid(normalizedEmail)) {
      setEmailInvalid(true);
      emailRef.current?.focus();
      return;
    }
    if (view !== 'recovery') {
      if (!password) {
        setPasswordError('请输入密码。');
        passwordRef.current?.focus();
        return;
      }
      const minimumPasswordLength = view === 'register' ? 10 : 8;
      if (password.length < minimumPasswordLength) {
        setPasswordError(`密码至少需要 ${minimumPasswordLength} 位字符。`);
        passwordRef.current?.focus();
        return;
      }
    }
    if (view === 'register') {
      if (password !== confirmPassword) {
        setPasswordMismatch(true);
        confirmPasswordRef.current?.focus();
        return;
      }
      if (!consent) {
        setConsentInvalid(true);
        consentRef.current?.focus();
        return;
      }
    }

    setStatus('submitting');
    setMessage('');
    setErrorCode('');
    const endpoint = view === 'login' ? '/api/auth/login' : view === 'register' ? '/api/auth/register' : '/api/auth/recovery';
    const body = view === 'recovery'
      ? { email: normalizedEmail, next: safeNext }
      : {
          email: normalizedEmail, password, next: safeNext,
          ...(view === 'register'
            ? { consent: CURRENT_TERMS_VERSION, trainingConsent: CURRENT_TRAINING_TERMS_VERSION }
            : consent ? { trainingConsent: CURRENT_TRAINING_TERMS_VERSION } : {}),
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
        if (data?.code === 'CONSENT_REQUIRED') {
          // 已同意当前版本数据训练条款的老用户无需勾选；其余用户必须勾选后重新提交。
          // 错误提示只显示在勾选框下方，保留已输入的密码便于直接重试。
          setErrorCode(data.code);
          setMessage('');
          setConsentInvalid(true);
          setStatus('idle');
          consentRef.current?.focus();
          return;
        }
        showError(data);
        return;
      }
      if (view === 'login') {
        saveRememberedEmail(rememberEmail, normalizedEmail);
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
    if (busy) return;
    setStatus('resending');
    setMessage('');
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          email: emailInput.trim(), next: safeNext,
          ...(consent ? { consent: CURRENT_TERMS_VERSION, trainingConsent: CURRENT_TRAINING_TERMS_VERSION } : {}),
        }),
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

  const submitLabel = status === 'submitting'
    ? view === 'login' ? '正在登录…' : view === 'register' ? '正在创建账号…' : '正在发送…'
    : view === 'login' ? '登录' : view === 'register' ? '注册并发送验证邮件' : '发送恢复邮件';

  return (
    <section className="auth-panel" aria-labelledby={view === 'recovery' ? 'login-heading' : `auth-tab-${view}`}>
      <div className="lex-auth-card">
        {authMessage ? (
          <div className="auth-notice" role="status">
            <Info size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>{authMessage}</span>
          </div>
        ) : null}

        <div className="auth-form-wrap">
          {view !== 'recovery' ? (
            <div className="auth-view-tabs" role="tablist" aria-label="登录或注册" onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                changeView(view === 'login' ? 'register' : 'login');
              }
            }}>
              <button type="button" role="tab" id="auth-tab-login" aria-selected={view === 'login'} aria-controls="auth-form-region" disabled={busy} onClick={() => changeView('login')}>登录</button>
              <button type="button" role="tab" id="auth-tab-register" aria-selected={view === 'register'} aria-controls="auth-form-region" disabled={busy} onClick={() => changeView('register')}>注册</button>
            </div>
          ) : <h2 id="login-heading" className="auth-heading">找回密码</h2>}

          {status === 'error' || (status === 'resending' && errorCode === 'EMAIL_NOT_CONFIRMED') ? (
            <div className="auth-feedback">
              {status === 'error' ? <StatusMessage tone="error">{message}</StatusMessage> : null}
              {errorCode === 'EMAIL_NOT_CONFIRMED' ? (
                <button type="button" className="auth-text-button auth-resend-button" disabled={busy} onClick={resendVerification}>
                  {status === 'resending' ? '正在发送…' : '重新发送验证邮件'}
                </button>
              ) : null}
            </div>
          ) : null}

          {view === 'register' && registrationComplete ? (
            <>
              <RegistrationSuccess next={safeNext} busy={busy} onResend={() => void resendVerification()} />
              {message && status === 'success' ? <div className="auth-feedback auth-feedback--bottom"><StatusMessage tone="success">{message}</StatusMessage></div> : null}
            </>
          ) : (
          <>
          <form onSubmit={submit} className="login-form" id="auth-form-region" role="tabpanel" aria-label="账户认证" noValidate>
            <div className="field">
              <label htmlFor="login-email">邮箱</label>
              <input
                ref={emailRef}
                id="login-email" name="email" type="email" inputMode="email" autoComplete="username"
                autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="next" maxLength={254} required disabled={busy}
                aria-invalid={emailInvalid} aria-describedby={emailInvalid ? 'login-email-error' : undefined}
                value={emailInput}
                onChange={(event) => {
                  const value = event.target.value;
                  setEmailInput(value);
                  if (emailInvalid && emailLooksValid(value)) setEmailInvalid(false);
                  if (status === 'error') { setStatus('idle'); setMessage(''); }
                }}
                onBlur={(event) => setEmailInvalid(!emailLooksValid(event.currentTarget.value))}
                placeholder="you@example.com"
              />
              {emailInvalid ? <span className="field-error" id="login-email-error"><CircleAlert size={14} strokeWidth={1.9} aria-hidden="true" />请输入有效邮箱，例如 you@example.com。</span> : null}
            </div>

            {view !== 'recovery' ? (
              <div className="field">
                <div className="field-label-row">
                  <label htmlFor="login-password">密码</label>
                  {view === 'register' ? <span className="field-hint" id="login-password-hint">10–72 位字符</span> : null}
                </div>
                <div className="login-input">
                  <input
                    ref={passwordRef}
                    id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={view === 'register' ? 'new-password' : 'current-password'}
                    minLength={view === 'register' ? 10 : undefined} maxLength={72} required value={password} disabled={busy}
                    aria-invalid={Boolean(passwordError)} aria-describedby={passwordError ? 'login-password-error' : view === 'register' ? 'login-password-hint' : undefined}
                    placeholder="YourPass123"
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (passwordError) setPasswordError('');
                      if (passwordMismatch) setPasswordMismatch(false);
                      if (status === 'error') { setStatus('idle'); setMessage(''); }
                    }}
                  />
                  <button type="button" className="login-password-toggle" aria-label={showPassword ? '隐藏密码' : '显示密码'} aria-pressed={showPassword} aria-controls="login-password" disabled={busy} onClick={() => setShowPassword((visible) => !visible)}>
                    {showPassword ? <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={18} strokeWidth={1.75} aria-hidden="true" />}
                  </button>
                </div>
                {passwordError ? <span className="field-error" id="login-password-error"><CircleAlert size={14} strokeWidth={1.9} aria-hidden="true" />{passwordError}</span> : null}
              </div>
            ) : null}

            {view === 'register' ? (
              <>
                <div className="field">
                  <label htmlFor="confirm-password">确认密码</label>
                  <div className="login-input">
                    <input
                      ref={confirmPasswordRef}
                      id="confirm-password" name="confirmPassword" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password"
                      minLength={10} maxLength={72} required value={confirmPassword} disabled={busy}
                      aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? 'confirm-password-error' : undefined}
                      onChange={(event) => { setConfirmPassword(event.target.value); setPasswordMismatch(false); }}
                      placeholder="YourPass123"
                    />
                    <button type="button" className="login-password-toggle" aria-label={showConfirmPassword ? '隐藏确认输入' : '显示确认输入'} aria-pressed={showConfirmPassword} aria-controls="confirm-password" disabled={busy} onClick={() => setShowConfirmPassword((visible) => !visible)}>
                      {showConfirmPassword ? <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" /> : <Eye size={18} strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                  </div>
                  {passwordMismatch ? <span className="field-error" id="confirm-password-error"><CircleAlert size={14} strokeWidth={1.9} aria-hidden="true" />两次输入的密码不一致。</span> : null}
                </div>
              </>
            ) : null}

            {view !== 'recovery' ? (
              <>
                <div className="consent-check">
                  <input
                    ref={consentRef}
                    id="login-consent" name={view === 'register' ? 'consent' : 'trainingConsent'} type="checkbox" aria-required={view === 'register' ? 'true' : undefined} disabled={busy}
                    aria-invalid={consentInvalid} aria-describedby={consentInvalid ? 'login-consent-error' : undefined}
                    checked={consent}
                    onChange={(event) => { setConsent(event.target.checked); if (event.target.checked) setConsentInvalid(false); }}
                  />
                  {view === 'register' ? (
                    <span>
                      <label htmlFor="login-consent">我已阅读并同意</label>
                      <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>、
                      <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>和
                      <a href="/terms/training" target="_blank" rel="noopener noreferrer">数据训练条款</a>
                    </span>
                  ) : (
                    <span>
                      <label htmlFor="login-consent">我已阅读并同意</label>
                      <a href="/terms/training" target="_blank" rel="noopener noreferrer">数据训练条款</a>
                    </span>
                  )}
                </div>
                {consentInvalid ? (
                  <span className="field-error field-error--consent" id="login-consent-error">
                    <CircleAlert size={14} strokeWidth={1.9} aria-hidden="true" />
                    {view === 'register' ? '请先阅读并同意相关条款。' : '请先阅读并勾选同意《数据训练条款》，再登录。'}
                  </span>
                ) : null}
              </>
            ) : null}

            {view === 'login' ? (
              <div className="login-form__options">
                <label className="auth-remember" htmlFor="login-remember">
                  <input id="login-remember" name="rememberEmail" type="checkbox" checked={rememberEmail} disabled={busy} onChange={(event) => setRememberEmail(event.target.checked)} />
                  <span>记住账号</span>
                </label>
                <button type="button" className="auth-text-button" disabled={busy} onClick={() => changeView('recovery')}>忘记密码</button>
              </div>
            ) : null}

            <Button type="submit" className="login-submit" disabled={busy} aria-busy={status === 'submitting'}>
              {status === 'submitting' ? <LoaderCircle className="login-spinner" size={18} aria-hidden="true" /> : null}
              {submitLabel}
              {status !== 'submitting' ? <ArrowRight size={17} strokeWidth={1.8} aria-hidden="true" /> : null}
            </Button>
          </form>
          {view === 'recovery' ? (
            <div className="auth-secondary-actions"><button type="button" className="auth-text-button" disabled={busy} onClick={() => changeView('login')}>返回登录</button></div>
          ) : null}
          {message && status === 'success' ? <div className="auth-feedback auth-feedback--bottom"><StatusMessage tone="success">{message}</StatusMessage></div> : null}
          </>
          )}
        </div>
      </div>
    </section>
  );
}
