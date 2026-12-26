'use client';

import { useEffect, useState } from 'react';
import { Info, X } from 'lucide-react';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

type GateState = 'loading' | 'hidden' | 'required' | 'saving' | 'error';

// 关闭只在本次标签页会话内生效：重新打开页面或条款版本更新后仍会提示。
const DISMISS_STORAGE_KEY = 'lexora.consent-gate.dismissed';

function isDismissedForVersion(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_STORAGE_KEY) === CURRENT_TERMS_VERSION;
  } catch {
    return false;
  }
}

function markDismissed(): void {
  try {
    window.sessionStorage.setItem(DISMISS_STORAGE_KEY, CURRENT_TERMS_VERSION);
  } catch {
    // sessionStorage 不可用时只关闭当前渲染，刷新页面后会再次提示。
  }
}

function clearDismissed(): void {
  try {
    window.sessionStorage.removeItem(DISMISS_STORAGE_KEY);
  } catch {
    // 忽略存储异常；同意记录已由服务端确认。
  }
}

export function ConsentGate() {
  // 已关闭的提示条在本次标签页会话内直接隐藏，不再请求服务端；服务端渲染始终从 loading 开始。
  const [state, setState] = useState<GateState>(() => (isDismissedForVersion() ? 'hidden' : 'loading'));
  const [errorMessage, setErrorMessage] = useState('暂时无法记录同意，请重试。');

  useEffect(() => {
    if (state !== 'loading') return;
    let cancelled = false;
    fetch('/api/account/consent')
      .then(async (response) => {
        if (cancelled) return;
        if (!response.ok) {
          setState('hidden');
          return;
        }
        const data = await response.json() as { upToDate?: boolean };
        setState(data.upToDate ? 'hidden' : 'required');
      })
      .catch(() => {
        if (!cancelled) setState('hidden');
      });
    return () => {
      cancelled = true;
    };
  }, [state]);

  if (state === 'loading' || state === 'hidden') return null;

  async function agree() {
    setState('saving');
    try {
      const response = await fetch('/api/account/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ termsVersion: CURRENT_TERMS_VERSION }),
      });
      if (response.ok) {
        clearDismissed();
        setState('hidden');
        return;
      }
      const data = await response.json().catch(() => ({})) as { error?: string };
      setErrorMessage(data.error ?? '暂时无法记录同意，请重试。');
      setState('error');
    } catch {
      setErrorMessage('暂时无法记录同意，请重试。');
      setState('error');
    }
  }

  function dismiss() {
    markDismissed();
    setState('hidden');
  }

  return (
    <section className="consent-gate" aria-label="条款同意">
      <div className="consent-gate__row">
        <p className="consent-gate__copy">
          <Info className="consent-gate__icon" size={14} aria-hidden="true" />
          <span>
            条款已更新（版本 {CURRENT_TERMS_VERSION}）。请阅读
            <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>、
            <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>
            后继续。
          </span>
        </p>
        <div className="consent-gate__actions">
          <button
            type="button"
            className="consent-gate__accept"
            disabled={state === 'saving'}
            onClick={() => void agree()}
          >
            {state === 'saving' ? '正在记录…' : '我已阅读并同意'}
          </button>
          <button
            type="button"
            className="consent-gate__dismiss"
            aria-label="关闭条款更新提示"
            title="关闭提示"
            onClick={dismiss}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      {state === 'error' ? <p className="consent-gate__error" role="alert">{errorMessage}</p> : null}
    </section>
  );
}
