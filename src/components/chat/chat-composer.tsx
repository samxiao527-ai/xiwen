'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowUp, BookOpenText, Paperclip, Sparkles, Square } from 'lucide-react';
import type { ObjectPointer } from '@/lib/chat/schema';
import { Button } from '@/components/ui/button';
import { AttachmentChip, type AttachmentChipState } from './attachment-chip';
import { ContextBadge } from './context-badge';
import { uploadText } from '@/lib/upload-text';
import { getUploadValidationError } from '@/lib/upload-rules';
import { toUserErrorMessage } from '@/lib/ui-errors';

const MAX_ATTACHMENTS = 4;
const AUTO_GROW_MAX_PX = 200;

export function draftStorageKey(conversationId?: string): string {
  return `xiwen:chat-draft:${conversationId ?? 'new'}`;
}

export function readChatDraft(key: string): { text: string; attachments: AttachmentChipState[] } {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { text?: string; attachments?: AttachmentChipState[] };
      return {
        text: parsed.text ?? '',
        attachments: (parsed.attachments ?? []).map((chip) => ({ ...chip, status: 'ready', file: undefined })),
      };
    }
  } catch {
    // 草稿损坏或不可读时按无草稿处理。
  }
  return { text: '', attachments: [] };
}

function writeChatDraft(key: string, text: string, attachments: AttachmentChipState[]) {
  try {
    const ready = attachments
      .filter((chip) => chip.status === 'ready')
      .map(({ id, filename, mimeType, sizeBytes, text }) => ({ id, filename, mimeType, sizeBytes, text }));
    sessionStorage.setItem(key, JSON.stringify({ text, attachments: ready }));
  } catch {
    // sessionStorage 不可用（如隐私模式）时静默降级，输入仍保留在内存中。
  }
}

export type SendOutcome = 'landed' | 'diverted' | 'failed';

export interface ChatComposerProps {
  conversationId?: string;
  currentObject: ObjectPointer | null;
  value: string;
  /** 第二个参数是草稿所属的会话键；缺省为当前会话。 */
  onValueChange: (value: string, draftKey?: string) => void;
  draftReady: boolean;
  loading: boolean;
  /** Changes the textarea min-height between the landing and conversation layouts. */
  variant?: 'landing' | 'conversation';
  onCancel: () => void;
  onSend: (text: string, attachments: AttachmentChipState[]) => Promise<SendOutcome>;
}

export interface ChatComposerRef {
  addFiles: (fileList: FileList | null) => void;
  focus: () => void;
  /** 失败后点击“重新生成”成功时，清掉仍与已发送内容一致的草稿。 */
  clearIfMatches: (text: string, attachments: AttachmentChipState[]) => void;
}

export const ChatComposer = forwardRef<ChatComposerRef, ChatComposerProps>(function ChatComposer({
  conversationId,
  currentObject,
  value,
  onValueChange,
  draftReady,
  loading,
  variant = 'conversation',
  onCancel,
  onSend,
}, ref) {
  const draftKey = draftStorageKey(conversationId);
  const [attachments, setAttachments] = useState<AttachmentChipState[]>(() => readChatDraft(draftKey).attachments);
  const [seenKey, setSeenKey] = useState(draftKey);
  const [uploadNotice, setUploadNotice] = useState('');
  const [sendPressed, setSendPressed] = useState(false);
  const [deepGrade, setDeepGrade] = useState(true);
  const [useEvidence, setUseEvidence] = useState(false);
  const attachmentsRef = useRef(attachments);
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const uploadControllers = useRef(new Map<string, AbortController>());
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastCompositionEnd = useRef<number | null>(null);

  useImperativeHandle(ref, () => ({
    addFiles,
    focus: () => textareaRef.current?.focus(),
    clearIfMatches: (text, sentAttachments) => {
      if (value !== text) return;
      const currentReady = attachmentsRef.current.filter((chip) => chip.status === 'ready');
      const sentReady = sentAttachments.filter((chip) => chip.status === 'ready');
      if (
        currentReady.length !== sentReady.length
        || currentReady.some((chip, index) => chip.id !== sentReady[index]?.id)
      ) return;
      onValueChange('', draftKey);
      updateAttachments(() => []);
      try { sessionStorage.removeItem(draftKey); } catch { /* 忽略 */ }
    },
  }));

  // 对话切换在渲染期间同步附件草稿（文本草稿由工作区同步）。
  if (seenKey !== draftKey) {
    const restored = readChatDraft(draftKey).attachments;
    setSeenKey(draftKey);
    attachmentsRef.current = restored;
    setAttachments(restored);
    setUploadNotice('');
  }

  useEffect(() => {
    const controllers = uploadControllers.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
    };
  }, [draftKey]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, AUTO_GROW_MAX_PX)}px`;
  }, [value, variant]);

  // 草稿按对话分键保存；成功的发送由提交处清除。
  useEffect(() => {
    if (!draftReady) return;
    writeChatDraft(draftKey, value, attachments);
  }, [draftReady, draftKey, value, attachments]);

  const uploading = attachments.some((chip) => chip.status === 'uploading');
  const hasReady = attachments.some((chip) => chip.status === 'ready');
  const canSend = (value.trim().length > 0 || hasReady) && !uploading;

  function updateAttachments(updater: (current: AttachmentChipState[]) => AttachmentChipState[]) {
    const next = updater(attachmentsRef.current);
    attachmentsRef.current = next;
    setAttachments(next);
  }

  function patchChip(id: string, patch: Partial<AttachmentChipState>) {
    updateAttachments((current) => current.map((chip) => (chip.id === id ? { ...chip, ...patch } : chip)));
  }

  async function uploadFile(id: string, file: File) {
    uploadControllers.current.get(id)?.abort();
    const controller = new AbortController();
    uploadControllers.current.set(id, controller);
    patchChip(id, { status: 'uploading', error: undefined, phase: 'preparing', progress: undefined });
    try {
      const text = await uploadText(file, {
        signal: controller.signal,
        onProgress: (progress, phase) => patchChip(id, { progress, phase }),
      });
      patchChip(id, { status: 'ready', text, file: undefined, error: undefined, phase: undefined, progress: undefined });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      patchChip(id, {
        status: 'error',
        error: toUserErrorMessage(cause, 'upload'),
        phase: undefined,
        progress: undefined,
      });
    } finally {
      if (uploadControllers.current.get(id) === controller) uploadControllers.current.delete(id);
    }
  }

  function addFiles(fileList: FileList | null) {
    if (!fileList) return;
    const files = Array.from(fileList);
    const room = Math.max(0, MAX_ATTACHMENTS - attachmentsRef.current.length);
    setUploadNotice(files.length > room ? '最多添加 4 个附件，请先移除已有附件' : '');
    const chips = files.slice(0, room).map((file): AttachmentChipState => {
      const validationError = getUploadValidationError(file);
      return {
        id: crypto.randomUUID(),
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        status: validationError ? 'error' : 'uploading',
        error: validationError ?? undefined,
        file: validationError ? undefined : file,
        phase: validationError ? undefined : 'preparing',
      };
    });
    updateAttachments((current) => [...current, ...chips]);
    for (const chip of chips) {
      if (chip.file) void uploadFile(chip.id, chip.file);
    }
  }

  function removeChip(id: string) {
    uploadControllers.current.get(id)?.abort();
    uploadControllers.current.delete(id);
    updateAttachments((current) => current.filter((chip) => chip.id !== id));
    setUploadNotice('');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || uploading) return;
    const ready = attachments.filter((chip) => chip.status === 'ready');
    if (!value.trim() && ready.length === 0) return;
    const submittedText = value;
    const submittedAttachments = attachments;
    const submittedDraftKey = draftKey;

    // 仅保留清晰的按压反馈，不让装饰动效打断输入。
    setSendPressed(true);
    window.setTimeout(() => setSendPressed(false), 120);

    // 发送即清空输入框，不再等整轮回复结束；若发送失败，再恢复原文与附件。
    onValueChange('', submittedDraftKey);
    updateAttachments(() => []);
    try { sessionStorage.removeItem(submittedDraftKey); } catch { /* 忽略 */ }

    let outcome: SendOutcome = 'failed';
    try {
      outcome = await onSend(submittedText, submittedAttachments);
    } catch {
      outcome = 'failed';
    }
    if (outcome === 'failed') {
      if (draftKeyRef.current === submittedDraftKey) {
        onValueChange(submittedText, submittedDraftKey);
        updateAttachments(() => submittedAttachments);
      } else {
        // 用户已切到其他会话：把失败原文写回原会话草稿，不污染当前会话。
        writeChatDraft(submittedDraftKey, submittedText, submittedAttachments);
        onValueChange(submittedText, submittedDraftKey);
      }
    }
  }

  return (
    <form
      className="chat-composer"
      onSubmit={submit}
      aria-labelledby="chat-composer-heading"
    >
      <h2 id="chat-composer-heading" className="visually-hidden">发送消息</h2>
      <ContextBadge object={currentObject} />
      {attachments.length ? (
        <ul className="attachment-list" aria-label="已添加附件">
          {attachments.map((chip) => (
            <AttachmentChip
              key={chip.id}
              chip={chip}
              onRemove={() => removeChip(chip.id)}
              onRetry={() => { if (chip.file) void uploadFile(chip.id, chip.file); }}
            />
          ))}
        </ul>
      ) : null}
      {uploadNotice ? <p className="composer-hint" role="status">{uploadNotice}</p> : null}
      <label htmlFor="chat-input" className="visually-hidden">输入消息</label>
      <span id="chat-input-hint" className="visually-hidden">Enter 发送，Shift + Enter 换行</span>
      <textarea
        ref={textareaRef}
        id="chat-input"
        name="message"
        rows={1}
        enterKeyHint="enter"
        maxLength={20_000}
        value={value}
        placeholder="输入问题，或粘贴作文、段落"
        aria-describedby="chat-input-hint"
        onChange={(event) => onValueChange(event.target.value)}
        onCompositionEnd={(event) => { lastCompositionEnd.current = event.timeStamp; }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey) return;
          event.preventDefault();
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (lastCompositionEnd.current !== null && Math.abs(event.timeStamp - lastCompositionEnd.current) < 50) return;
          event.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="composer-row">
        <div className="composer-modes" role="group" aria-label="回答方式">
          <button
            type="button"
            className="composer-mode"
            aria-pressed={deepGrade}
            title="按 IB 评分标准展开分析，并给出可执行的修改方向"
            onClick={() => setDeepGrade((current) => !current)}
          >
            <Sparkles aria-hidden="true" />
            <span>深度批改</span>
          </button>
          <button
            type="button"
            className="composer-mode"
            aria-pressed={useEvidence}
            title="优先引用作品原文或可核查的出处，并标注证据位置"
            onClick={() => setUseEvidence((current) => !current)}
          >
            <BookOpenText aria-hidden="true" />
            <span>作品证据</span>
          </button>
        </div>
        <span className="composer-row-spacer" aria-hidden="true" />
        <div className="composer-attach-wrap">
          <button
            type="button"
            className="composer-attach"
            aria-label="附件"
            onClick={() => fileRef.current?.click()}
            disabled={attachments.length >= MAX_ATTACHMENTS}
          >
            <Paperclip size={16} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
        <input
          ref={fileRef}
          id="chat-attachment"
          name="attachment"
          type="file"
          hidden
          multiple
        />
        {loading ? (
          <Button
            type="button"
            className="composer-stop"
            aria-label="停止等待"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }}
          >
            <Square size={14} fill="currentColor" aria-hidden="true" />
          </Button>
        ) : (
          <Button type="submit" className={`composer-send${sendPressed ? ' is-pressed' : ''}`} aria-label="发送" disabled={!canSend}>
            <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />
          </Button>
        )}
      </div>
    </form>
  );
});
