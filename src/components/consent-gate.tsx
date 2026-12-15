'use client';

import { useEffect, useState } from 'react';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

type GateState = 'loading' | 'hidden' | 'required' | 'saving' | 'error';

export function ConsentGate() {
  const [state, setState] = useState<GateState>('loading');
  const [errorMessage, setErrorMessage] = useState('暂时无法记录同意，请重试。');

  useEffect(() => {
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
  }, []);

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

  return (
    <section className="consent-gate" aria-label="条款同意">
      <p>
        条款已更新（版本 {CURRENT_TERMS_VERSION}）。请阅读
        <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>、
        <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>和
        <a href="/refunds" target="_blank" rel="noopener noreferrer">退款规则</a>
        后继续。
      </p>
      <button type="button" disabled={state === 'saving'} onClick={() => void agree()}>
        {state === 'saving' ? '正在记录…' : '我已阅读并同意'}
      </button>
      {state === 'error' ? <p role="alert">{errorMessage}</p> : null}
    </section>
  );
}
