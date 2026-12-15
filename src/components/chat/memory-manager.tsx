'use client';

import { useState } from 'react';
import { toUserErrorMessage } from '@/lib/ui-errors';

export interface MemoryItemData {
  id: string;
  kind: string;
  category: string;
  content: string;
  status: string;
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
  updatedAt: string;
  sources: Array<{ essayId: string }>;
}

const CATEGORY_GROUPS: Array<{ key: string; label: string }> = [
  { key: 'preference', label: '学习偏好' },
  { key: 'writing_trait', label: '写作特点' },
  { key: 'learning_track', label: '学习轨迹' },
];

function kindLabel(memory: MemoryItemData): string {
  if (memory.status === 'invalid') return '已失效';
  return memory.kind === 'explicit' ? '你告诉我的' : '来自分析';
}

function metaText(memory: MemoryItemData): string {
  const parts: string[] = [kindLabel(memory)];
  if (memory.kind === 'analytic' && memory.sources.length > 0) parts.push(`来源 · ${memory.sources.length} 篇作文`);
  if (memory.validFrom && memory.validTo) parts.push(`${memory.validFrom.slice(0, 10)} 至 ${memory.validTo.slice(0, 10)}`);
  else parts.push(`记于 ${memory.createdAt.slice(0, 10)}`);
  return parts.join(' · ');
}

// 记忆管理：分类查看、查看来源、逐条修改、逐条删除（单确认）与全部清除（双确认）。
// 操作走真实 Memory API 并重新拉取列表；删除记忆不影响作文与报告。
export function MemoryManager({ memories, warning }: { memories: MemoryItemData[]; warning?: string }) {
  const [items, setItems] = useState(memories);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearStep, setClearStep] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function reload() {
    const response = await fetch('/api/memories', { cache: 'no-store' });
    const data = await response.json().catch(() => ({})) as { memories?: MemoryItemData[] };
    if (response.ok && data.memories) setItems(data.memories);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(toUserErrorMessage(cause, 'operation'));
    } finally {
      setBusy(false);
    }
  }

  async function save(memory: MemoryItemData, form: HTMLFormElement) {
    const formData = new FormData(form);
    await run(async () => {
      const response = await fetch(`/api/memories/${memory.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          category: String(formData.get('category') ?? memory.category),
          content: String(formData.get('content') ?? memory.content),
          expectedUpdatedAt: memory.updatedAt,
        }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法更新学习记忆，请稍后重试');
      setEditingId(null);
      await reload();
    });
  }

  async function removeOne(memory: MemoryItemData) {
    await run(async () => {
      const response = await fetch(`/api/memories/${memory.id}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法删除学习记忆，请稍后重试');
      setDeletingId(null);
      await reload();
    });
  }

  async function clearAll() {
    await run(async () => {
      const response = await fetch('/api/memories/clear', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: 'all', confirm: true }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? '暂时无法清除学习记忆，请稍后重试');
      setClearStep(false);
      await reload();
    });
  }

  return (
    <section className="memory-manager" aria-label="学习记忆管理">
      {warning ? <p className="memory-warning" role="alert">{warning}</p> : null}
      {error ? <p className="memory-error" role="alert">{error}</p> : null}
      {items.length === 0 ? (
        <p className="memory-empty">学习记忆已清空。你的作文、报告与对话不受影响。</p>
      ) : (
        CATEGORY_GROUPS.map((group) => {
          const groupItems = items.filter((memory) => memory.category === group.key);
          if (groupItems.length === 0) return null;
          return (
            <section className="memory-group" key={group.key} aria-label={group.label}>
              <h3>{group.label}</h3>
              <ul className="memory-list">
                {groupItems.map((memory) => (
                  <li className="memory-item" key={memory.id}>
                    {editingId === memory.id ? (
                      <form
                        className="memory-edit-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void save(memory, event.currentTarget);
                        }}
                      >
                        <label>
                          记忆分类
                          <select name="category" defaultValue={memory.category}>
                            {CATEGORY_GROUPS.map((option) => (
                              <option key={option.key} value={option.key}>{option.label}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          记忆内容
                          <textarea name="content" rows={3} defaultValue={memory.content} maxLength={2_000} required />
                        </label>
                        <div className="memory-form-actions">
                          <button type="submit" className="button button-primary" disabled={busy}>保存修改</button>
                          <button type="button" className="button button-secondary" onClick={() => setEditingId(null)} disabled={busy}>取消</button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p className="memory-content">{memory.content}</p>
                        <p className="memory-meta">{metaText(memory)}</p>
                        <div className="memory-item-actions">
                          <button type="button" className="button button-quiet" onClick={() => { setEditingId(memory.id); setDeletingId(null); }} disabled={busy}>修改</button>
                          {deletingId === memory.id ? (
                            <>
                              <button type="button" className="button button-secondary" onClick={() => void removeOne(memory)} disabled={busy}>确认删除</button>
                              <button type="button" className="button button-quiet" onClick={() => setDeletingId(null)} disabled={busy}>取消</button>
                            </>
                          ) : (
                            <button type="button" className="button button-quiet" onClick={() => { setDeletingId(memory.id); setEditingId(null); }} disabled={busy}>删除</button>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
      {items.length > 0 ? (
        <div className="memory-clear-area">
          {clearStep ? (
            <div className="memory-clear-confirm" role="alert">
              <p>将删除全部 {items.length} 条学习记忆，此操作不可恢复；你的作文、稿件、报告与对话不受影响。</p>
              <div className="memory-form-actions">
                <button type="button" className="button button-secondary" onClick={() => void clearAll()} disabled={busy}>确认清除全部记忆</button>
                <button type="button" className="button button-quiet" onClick={() => setClearStep(false)} disabled={busy}>取消</button>
              </div>
            </div>
          ) : (
            <button type="button" className="button button-quiet" onClick={() => setClearStep(true)} disabled={busy}>全部清除</button>
          )}
        </div>
      ) : null}
    </section>
  );
}
