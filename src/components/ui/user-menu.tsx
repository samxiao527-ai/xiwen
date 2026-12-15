'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Download, Eraser, LogOut, ScrollText, Trash2 } from 'lucide-react';
import { toUserErrorMessage } from '@/lib/ui-errors';

export function UserMenu({ email, signOutAction = '/auth/signout' }: { email: string; signOutAction?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [memoryConfirm, setMemoryConfirm] = useState(false);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryStatus, setMemoryStatus] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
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

  async function clearCourseMemories() {
    if (memoryBusy) return;
    setMemoryBusy(true);
    setMemoryStatus('');
    try {
      const response = await fetch('/api/memories/clear', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: 'all', confirm: true }),
      });
      const data = await response.json().catch(() => ({})) as { cleared?: number; error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法清除学习记忆，请稍后重试。');
      setMemoryStatus(`已清除 ${data.cleared ?? 0} 条学习记忆`);
      setMemoryConfirm(false);
    } catch (cause) {
      setMemoryStatus(toUserErrorMessage(cause, 'operation'));
    } finally {
      setMemoryBusy(false);
    }
  }

  async function exportMyData() {
    if (exportBusy) return;
    setExportBusy(true);
    setExportStatus('');
    try {
      const response = await fetch('/api/account/export', { method: 'POST' });
      const data = await response.json().catch(() => ({})) as { downloadUrl?: string; error?: string };
      if (!response.ok || !data.downloadUrl) throw new Error(data.error ?? '暂时无法导出数据，请稍后重试。');
      const anchor = document.createElement('a');
      anchor.href = data.downloadUrl;
      anchor.download = '';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setExportStatus('导出已开始下载，链接 10 分钟内有效。');
    } catch (cause) {
      setExportStatus(toUserErrorMessage(cause, 'operation'));
    } finally {
      setExportBusy(false);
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
          <button type="button" className="user-menu-item" onClick={() => { setMemoryConfirm(true); setMemoryStatus(''); }}>
            <Eraser size={15} aria-hidden="true" />
            清除此课程学习记忆
          </button>
          {memoryConfirm ? (
            <div className="user-menu-confirm">
              <p>清除后无法恢复，对话记录会保留。</p>
              <div>
                <button type="button" disabled={memoryBusy} onClick={() => void clearCourseMemories()}>确认清除学习记忆</button>
                <button type="button" disabled={memoryBusy} onClick={() => setMemoryConfirm(false)}>取消</button>
              </div>
            </div>
          ) : null}
          {memoryStatus ? <p className="user-menu-status" role="status">{memoryStatus}</p> : null}
          <button type="button" className="user-menu-item" disabled={exportBusy} onClick={() => void exportMyData()}>
            <Download size={15} aria-hidden="true" />
            {exportBusy ? '正在准备导出…' : '导出我的数据'}
          </button>
          {exportStatus ? <p className="user-menu-status" role="status">{exportStatus}</p> : null}
          <div className="user-menu-legal">
            <ScrollText size={14} aria-hidden="true" />
            <a href="/privacy" target="_blank" rel="noopener noreferrer">隐私政策</a>
            <a href="/terms" target="_blank" rel="noopener noreferrer">服务条款</a>
            <a href="/refunds" target="_blank" rel="noopener noreferrer">退款规则</a>
          </div>
          <button type="button" className="user-menu-item user-menu-danger" onClick={() => { setDeleteConfirm(true); setDeleteStatus(''); setDeleteEmail(''); }}>
            <Trash2 size={15} aria-hidden="true" />
            注销账号
          </button>
          {deleteConfirm ? (
            <div className="user-menu-confirm">
              <p>注销将永久删除你的作文、报告、对话与学习记忆，仅依法保留必要交易字段，无法恢复。请输入本人邮箱确认。</p>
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
