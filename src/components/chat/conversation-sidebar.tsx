'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, MessageSquareText, PanelRightClose, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toUserErrorMessage } from '@/lib/ui-errors';

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  preview?: string;
}

interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId?: string;
  activePreview?: string;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function ConversationList({ conversations, activeId, activePreview, onSelect, onRename, onDelete }: ConversationListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  if (conversations.length === 0) {
    return <div className="sidebar-empty"><MessageSquareText size={20} aria-hidden="true" /><p>还没有历史对话</p><span>开始一次对话，你的问题和追问会保存在这里。</span></div>;
  }

  async function saveTitle(id: string) {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await onRename(id, title);
      setEditingId(null);
    } catch (cause) {
      setActionError(toUserErrorMessage(cause, 'operation'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete(id: string) {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await onDelete(id);
      setDeletingId(null);
    } catch (cause) {
      setActionError(toUserErrorMessage(cause, 'operation'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {actionError ? <p className="sidebar-action-error" role="alert">{actionError}</p> : null}
      <ol className="conversation-list">
        {conversations.map((conversation, index) => {
          const active = conversation.id === activeId;
          const preview = active ? activePreview ?? conversation.preview : conversation.preview;
          const editing = editingId === conversation.id;
          return (
            <li className="conversation-entry" key={conversation.id} style={{ '--entry-index': index } as React.CSSProperties}>
              {editing ? (
                <form className="conversation-edit-form" onSubmit={(event) => { event.preventDefault(); void saveTitle(conversation.id); }}>
                  <label className="visually-hidden" htmlFor={`rename-${conversation.id}`}>会话标题</label>
                  <input
                    id={`rename-${conversation.id}`}
                    value={draft}
                    maxLength={120}
                    autoFocus
                    disabled={busy}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Escape') setEditingId(null); }}
                  />
                  <div className="conversation-edit-actions">
                    <button type="submit" disabled={busy || !draft.trim()}>保存标题</button>
                    <button type="button" onClick={() => setEditingId(null)}>取消</button>
                  </div>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="conversation-item"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(conversation.id)}
                  >
                    <span className="conversation-title" title={conversation.title}>{conversation.title}</span>
                    {preview ? <span className="conversation-preview">{preview}</span> : null}
                    <span className="conversation-date">{conversation.updatedAt.slice(0, 10)}</span>
                  </button>
                  <span className="conversation-actions">
                    <button
                      type="button"
                      aria-label={`重命名 ${conversation.title}`}
                      title="重命名"
                      onClick={() => { setEditingId(conversation.id); setDraft(conversation.title); setDeletingId(null); setActionError(''); }}
                    >
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${conversation.title}`}
                      title="删除"
                      onClick={() => { setDeletingId(conversation.id); setEditingId(null); setActionError(''); }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </span>
                  {deletingId === conversation.id ? (
                    <div className="conversation-delete-confirm" role="group" aria-label={`删除 ${conversation.title}`}>
                      <p>删除这段学习记录？此操作不可恢复。</p>
                      <div>
                        <button type="button" disabled={busy} onClick={() => void confirmDelete(conversation.id)}>确认删除会话</button>
                        <button type="button" disabled={busy} onClick={() => setDeletingId(null)}>取消</button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

interface ConversationSidebarProps extends ConversationListProps {
  collapsed: boolean;
  onToggle: () => void;
  onNewConversation: () => void;
}

export function ConversationSidebar({
  conversations,
  activeId,
  activePreview,
  onSelect,
  onRename,
  onDelete,
  collapsed,
  onToggle,
  onNewConversation,
}: ConversationSidebarProps) {
  const sidebarRef = useRef<HTMLElement>(null);
  const restoreToggleFocus = useRef(false);

  useEffect(() => {
    if (!restoreToggleFocus.current) return;
    sidebarRef.current?.querySelector<HTMLButtonElement>('.sidebar-icon-button[aria-expanded]')?.focus();
    restoreToggleFocus.current = false;
  }, [collapsed]);

  function handleToggle() {
    restoreToggleFocus.current = true;
    onToggle();
  }

  return (
    <aside ref={sidebarRef} className={`conversation-sidebar${collapsed ? ' is-collapsed' : ''}`} id="conversation-sidebar" aria-label="历史对话">
      {collapsed ? (
        <button type="button" className="sidebar-icon-button" aria-label="展开历史" title="展开历史" aria-expanded="false" onClick={handleToggle}>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      ) : (
        <>
          <div className="sidebar-heading">
            <span>历史对话</span>
            <span className="sidebar-actions">
              <button type="button" className="sidebar-icon-button" aria-label="开始新对话" title="新建会话" onClick={onNewConversation}>
                <Plus size={16} aria-hidden="true" />
              </button>
              <button type="button" className="sidebar-icon-button" aria-label="收起历史" title="收起历史" aria-expanded="true" onClick={handleToggle}>
                <PanelRightClose size={17} aria-hidden="true" />
              </button>
            </span>
          </div>
          <ConversationList conversations={conversations} activeId={activeId} activePreview={activePreview} onSelect={onSelect} onRename={onRename} onDelete={onDelete} />
        </>
      )}
    </aside>
  );
}

export function ConversationDrawer({ open, onClose, conversations, activeId, activePreview, onSelect, onRename, onDelete }: ConversationListProps & { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="conversation-drawer"
      id="conversation-drawer"
      aria-label="历史对话"
      onClose={onClose}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div className="drawer-head">
        <h2>历史对话</h2>
        <button type="button" className="drawer-close" onClick={onClose} autoFocus aria-label="关闭历史对话"><X size={19} aria-hidden="true" /><span>关闭</span></button>
      </div>
      <ConversationList
        conversations={conversations}
        activeId={activeId}
        activePreview={activePreview}
        onSelect={(id) => { onSelect(id); onClose(); }}
        onRename={onRename}
        onDelete={onDelete}
      />
    </dialog>
  );
}
