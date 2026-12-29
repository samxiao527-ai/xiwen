'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { toUserErrorMessage } from '@/lib/ui-errors';

export function UserMenu({ email, signOutAction = '/auth/signout' }: { email: string; signOutAction?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState('');
  const [dataPlanOptedIn, setDataPlanOptedIn] = useState<boolean | null>(null);
  const [dataPlanBusy, setDataPlanBusy] = useState(false);
  const [dataPlanError, setDataPlanError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch('/api/account/data-improvement', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as { optedIn?: boolean; error?: string };
        if (!response.ok) throw new Error(data.error ?? '暂时无法读取数据改进计划状态，请稍后重试。');
        if (!cancelled) setDataPlanOptedIn(data.optedIn === true);
      })
      .catch((cause) => {
        if (cancelled) return;
        setDataPlanOptedIn(null);
        setDataPlanError(cause instanceof Error ? cause.message : '暂时无法读取数据改进计划状态，请稍后重试。');
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  function toggleMenu() {
    if (!open) {
      setDataPlanOptedIn(null);
      setDataPlanError('');
    }
    setOpen(!open);
  }

  async function toggleDataPlan() {
    if (dataPlanBusy || dataPlanOptedIn === null) return;
    const nextOptedIn = !dataPlanOptedIn;
    setDataPlanBusy(true);
    setDataPlanError('');
    try {
      const response = await fetch('/api/account/data-improvement', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ optedIn: nextOptedIn }),
      });
      const data = await response.json().catch(() => ({})) as { optedIn?: boolean; error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法保存数据改进计划设置，请稍后重试。');
      setDataPlanOptedIn(data.optedIn === true);
    } catch (cause) {
      setDataPlanError(cause instanceof Error ? cause.message : '暂时无法保存数据改进计划设置，请稍后重试。');
    } finally {
      setDataPlanBusy(false);
    }
  }

  async function deleteMyAccount() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteStatus('');
    try {
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'DELETE', email: deleteEmail }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法注销账号，请稍后重试。');
      router.push('/');
      router.refresh();
    } catch (cause) {
      setDeleteStatus(toUserErrorMessage(cause, 'operation'));
      setDeleteBusy(false);
    }
  }

  const initial = email.trim().charAt(0).toUpperCase() || '用';

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="user-menu-trigger"
        aria-label="账户菜单"
        aria-expanded={open}
        aria-controls="user-menu-panel"
        onClick={toggleMenu}
      >
        <span className="user-avatar" aria-hidden="true">{initial}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="user-menu-panel" id="user-menu-panel">
          <div className="user-menu-account">
            <span className="user-menu-identity" aria-hidden="true">{initial}</span>
            <p className="user-menu-email" title={email}>{email}</p>
          </div>

          <div className="user-menu-body">
            <div className="user-menu-group user-menu-group--data">
              <button
                type="button"
                role="switch"
                aria-checked={dataPlanOptedIn === true}
                className="user-menu-item user-menu-data-plan"
                disabled={dataPlanOptedIn === null || dataPlanBusy}
                onClick={() => void toggleDataPlan()}
              >
                <span>数据改进计划</span>
                <span className="user-menu-data-state">
                  {dataPlanBusy ? '保存中…' : dataPlanOptedIn === null ? (dataPlanError ? '读取失败' : '读取中…') : dataPlanOptedIn ? '已开启' : '未开启'}
                </span>
                <span className="user-menu-switch" aria-hidden="true"><span className="user-menu-switch-knob" /></span>
              </button>
              {dataPlanError ? <p className="user-menu-status" role="alert">{dataPlanError}</p> : null}
            </div>

            <div className="user-menu-group user-menu-group--danger">
              <button type="button" className="user-menu-item user-menu-danger" onClick={() => { setDeleteConfirm(true); setDeleteStatus(''); setDeleteEmail(''); }}>
                <span>注销账号</span>
              </button>
              {deleteConfirm ? (
                <div className="user-menu-confirm">
                  <p>注销将永久删除你的作文、报告、对话与学习记忆，无法恢复。请输入本人邮箱确认。</p>
                  <input
                    type="email"
                    aria-label="输入本人邮箱确认注销"
                    placeholder={email}
                    autoComplete="off"
                    value={deleteEmail}
                    onChange={(event) => setDeleteEmail(event.target.value)}
                  />
                  <div>
                    <button
                      type="button"
                      disabled={deleteBusy || deleteEmail.trim().toLowerCase() !== email.trim().toLowerCase()}
                      onClick={() => void deleteMyAccount()}
                    >
                      {deleteBusy ? '正在注销…' : '确认永久注销'}
                    </button>
                    <button type="button" disabled={deleteBusy} onClick={() => setDeleteConfirm(false)}>取消</button>
                  </div>
                </div>
              ) : null}
              {deleteStatus ? <p className="user-menu-status" role="alert">{deleteStatus}</p> : null}
            </div>
          </div>

          <div className="user-menu-footer">
            <div className="user-menu-legal">
              <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>
              <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>
            </div>
            <form className="user-menu-signout" action={signOutAction} method="post">
              <button type="submit" className="user-menu-signout-button">
                <span>退出</span>
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
