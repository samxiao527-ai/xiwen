'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MessageSquareText, PanelLeftClose, PanelLeftOpen, Pencil, Search, SquarePen, Trash2, X } from 'lucide-react';
import { MatrixMark } from '@/components/brand';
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

interface ConversationListRenderProps extends ConversationListProps {
  now: number | null;
  emptyMode?: 'history' | 'search';
}

/** 与 DSH 一致：只对真正溢出、且离开与可见边缘相差超过 8px 的标题启动传送带。 */
const MARQUEE_MIN_REVEAL_PX = 8;
const MARQUEE_PIXELS_PER_MS = 0.03;

function startTitleMarquee(row: HTMLElement): void {
  const title = row.querySelector<HTMLElement>('.conversation-title');
  if (!title || title.dataset.marquee !== undefined) return;
  const range = title.scrollWidth - title.clientWidth;
  if (range <= MARQUEE_MIN_REVEAL_PX) return;
  title.style.setProperty('--conversation-marquee-range', `${range}px`);
  title.style.setProperty('--conversation-marquee-duration', `${Math.round(range / MARQUEE_PIXELS_PER_MS)}ms`);
  title.dataset.marquee = '';
}

function restTitleMarquee(row: HTMLElement): void {
  const title = row.querySelector<HTMLElement>('.conversation-title');
  if (!title) return;
  delete title.dataset.marquee;
  title.style.removeProperty('--conversation-marquee-range');
  title.style.removeProperty('--conversation-marquee-duration');
}

/** DSH 风格的紧凑相对时间：刚刚 / 5分钟 / 2小时 / 3天 / 2个月 / 1年。 */
export function formatConversationTime(value: string, now: number): string {
  const updatedAt = Date.parse(value);
  if (!Number.isFinite(updatedAt)) return '';
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 60) return '刚刚';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}天`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}个月`;
  return `${Math.floor(days / 365)}年`;
}

function fullTimeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function subscribeToMinute(onStoreChange: () => void): () => void {
  const timer = window.setInterval(onStoreChange, 60_000);
  return () => window.clearInterval(timer);
}

function getMinuteSnapshot(): number {
  return Math.floor(Date.now() / 60_000) * 60_000;
}

function getServerMinuteSnapshot(): null {
  return null;
}

function useCurrentTime(): number | null {
  return useSyncExternalStore(subscribeToMinute, getMinuteSnapshot, getServerMinuteSnapshot);
}

function ConversationList({
  conversations,
  activeId,
  onSelect,
  onRename,
  onDelete,
  now,
  emptyMode = 'history',
}: ConversationListRenderProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  if (conversations.length === 0) {
    return (
      <div className={`sidebar-empty${emptyMode === 'search' ? ' is-search' : ''}`}>
        {emptyMode === 'search' ? <Search size={22} aria-hidden="true" /> : <MessageSquareText size={22} aria-hidden="true" />}
        <p>{emptyMode === 'search' ? '无匹配会话' : '暂无会话'}</p>
        <span>{emptyMode === 'search' ? '换个关键词试试。' : '开始一次对话，你的问题和追问会保存在这里。'}</span>
      </div>
    );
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
        {conversations.map((conversation) => {
          const active = conversation.id === activeId;
          const editing = editingId === conversation.id;
          const timeLabel = now === null ? '' : formatConversationTime(conversation.updatedAt, now);
          return (
            <li className={`conversation-entry${active ? ' is-active' : ''}`} key={conversation.id}>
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
                  <div
                    className="conversation-row"
                    onPointerEnter={(event) => { if (event.pointerType !== 'touch') startTitleMarquee(event.currentTarget); }}
                    onPointerLeave={(event) => restTitleMarquee(event.currentTarget)}
                  >
                    <button
                      type="button"
                      className="conversation-item"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => onSelect(conversation.id)}
                    >
                      <span className="conversation-title"><span className="conversation-title-travel">{conversation.title}</span></span>
                      <span className="conversation-resting">
                        <time
                          className="conversation-date"
                          dateTime={conversation.updatedAt}
                          title={now === null ? undefined : fullTimeLabel(conversation.updatedAt)}
                        >
                          {timeLabel}
                        </time>
                      </span>
                    </button>
                    <span className="conversation-actions">
                      <button
                        type="button"
                        aria-label={`重命名 ${conversation.title}`}
                        title="重命名"
                        onClick={() => { setEditingId(conversation.id); setDraft(conversation.title); setDeletingId(null); setActionError(''); }}
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${conversation.title}`}
                        title="删除"
                        onClick={() => { setDeletingId(conversation.id); setEditingId(null); setActionError(''); }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </span>
                  </div>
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
  onSelect,
  onRename,
  onDelete,
  collapsed,
  onToggle,
  onNewConversation,
}: ConversationSidebarProps) {
  const sidebarRef = useRef<HTMLElement>(null);
  const restoreToggleFocus = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const now = useCurrentTime();

  const normalizedQuery = deferredQuery.trim().toLowerCase();
  const visibleConversations = useMemo(() => {
    if (!normalizedQuery) return conversations;
    return conversations.filter((conversation) => conversation.title.toLowerCase().includes(normalizedQuery));
  }, [conversations, normalizedQuery]);

  useEffect(() => {
    if (!restoreToggleFocus.current) return;
    sidebarRef.current?.querySelector<HTMLButtonElement>('.chat-sidebar-icon-button[aria-expanded]')?.focus();
    restoreToggleFocus.current = false;
  }, [collapsed]);

  useEffect(() => {
    if (!searchOpen || collapsed) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [searchOpen, collapsed]);

  function handleToggle() {
    if (!collapsed) {
      setSearchOpen(false);
      setQuery('');
    }
    restoreToggleFocus.current = true;
    onToggle();
  }

  function closeSearch() {
    setQuery('');
    setSearchOpen(false);
    window.requestAnimationFrame(() => searchTriggerRef.current?.focus());
  }

  function openSearchFromRail() {
    restoreToggleFocus.current = false;
    setSearchOpen(true);
    onToggle();
  }

  return (
    <aside ref={sidebarRef} className={`conversation-sidebar${collapsed ? ' is-collapsed' : ''}`} id="conversation-sidebar" aria-label="历史对话">
      {collapsed ? (
        <div className="sidebar-collapsed-actions">
          <button
            type="button"
            className="chat-sidebar-icon-button chat-sidebar-rail-button chat-sidebar-rail-toggle"
            aria-label="展开历史"
            title="展开历史"
            aria-expanded="false"
            onClick={handleToggle}
          >
            <MatrixMark className="chat-sidebar-rail-mark" />
            <PanelLeftOpen className="chat-sidebar-rail-panel" size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="chat-sidebar-icon-button chat-sidebar-rail-button"
            aria-label="开始新对话"
            title="新建会话"
            onClick={onNewConversation}
          >
            <SquarePen size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="chat-sidebar-icon-button chat-sidebar-rail-button"
            aria-label="搜索会话"
            title="搜索会话"
            onClick={openSearchFromRail}
          >
            <Search size={18} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <div className="chat-sidebar-topbar">
            <button
              type="button"
              className="chat-sidebar-icon-button"
              aria-label="收起历史"
              title="收起历史"
              aria-expanded="true"
              onClick={handleToggle}
            >
              <PanelLeftClose size={16} aria-hidden="true" />
            </button>
          </div>
          <button type="button" className="chat-sidebar-new" aria-label="开始新对话" onClick={onNewConversation}>
            <SquarePen size={14} aria-hidden="true" />
            <span>新对话</span>
          </button>
          <div className={`chat-sidebar-section-head${searchOpen ? ' is-searching' : ''}`}>
            {searchOpen ? (
              <div className="chat-sidebar-search" role="search">
                <Search size={14} aria-hidden="true" />
                <label className="visually-hidden" htmlFor="conversation-search">搜索会话</label>
                <input
                  ref={searchInputRef}
                  id="conversation-search"
                  type="search"
                  value={query}
                  placeholder="搜索会话名称"
                  autoComplete="off"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      closeSearch();
                    }
                  }}
                />
                <button type="button" className="chat-sidebar-search-clear" aria-label="清除搜索" title="清除搜索" onClick={closeSearch}>
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <>
                <p className="chat-sidebar-section-label">最近对话</p>
                <button
                  ref={searchTriggerRef}
                  type="button"
                  className="chat-sidebar-icon-button chat-sidebar-search-trigger"
                  aria-label="搜索会话"
                  title="搜索会话"
                  onClick={() => setSearchOpen(true)}
                >
                  <Search size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
          <div className="chat-sidebar-scroll">
            <ConversationList
              conversations={visibleConversations}
              activeId={activeId}
              onSelect={onSelect}
              onRename={onRename}
              onDelete={onDelete}
              now={now}
              emptyMode={normalizedQuery ? 'search' : 'history'}
            />
          </div>
        </>
      )}
    </aside>
  );
}

export function ConversationDrawer({ open, onClose, conversations, activeId, onSelect, onRename, onDelete }: ConversationListProps & { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const now = useCurrentTime();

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
        <button type="button" className="drawer-close" onClick={onClose} autoFocus aria-label="关闭历史对话"><X size={16} aria-hidden="true" /><span>关闭</span></button>
      </div>
      <div className="chat-sidebar-scroll">
        <ConversationList
          conversations={conversations}
          activeId={activeId}
          onSelect={(id) => { onSelect(id); onClose(); }}
          onRename={onRename}
          onDelete={onDelete}
          now={now}
        />
      </div>
    </dialog>
  );
}
