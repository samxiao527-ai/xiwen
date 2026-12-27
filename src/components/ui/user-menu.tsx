'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, LogOut, ScrollText, Trash2 } from 'lucide-react';
import { toUserErrorMessage } from '@/lib/ui-errors';

export function UserMenu({ email, signOutAction = '/auth/signout' }: { email: string; signOutAction?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState('');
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

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="user-menu-trigger"
        aria-label="账户菜单"
        aria-expanded={open}
        aria-controls="user-menu-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="user-avatar" aria-hidden="true">{email.trim().charAt(0).toUpperCase() || '用'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="user-menu-panel" id="user-menu-panel">
          <p className="user-menu-email">{email}</p>
          <div className="user-menu-legal">
            <ScrollText size={14} aria-hidden="true" />
            <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>
            <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>
          </div>
          <button type="button" className="user-menu-item user-menu-danger" onClick={() => { setDeleteConfirm(true); setDeleteStatus(''); setDeleteEmail(''); }}>
            <Trash2 size={15} aria-hidden="true" />
            注销账号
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
          <form action={signOutAction} method="post">
            <button type="submit" className="user-menu-item">
              <LogOut size={15} aria-hidden="true" />
              退出
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
