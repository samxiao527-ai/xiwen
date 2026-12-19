'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Paperclip, SendHorizontal, Square } from 'lucide-react';
import type { ObjectPointer } from '@/lib/chat/schema';
import { Button } from '@/components/ui/button';
import { ComposerTooltip } from '@/components/ui/chat-primitives';
import { AttachmentChip, type AttachmentChipState } from './attachment-chip';
import { ContextBadge } from './context-badge';
import { uploadText } from '@/lib/upload-text';
import { getUploadValidationError, UPLOAD_ACCEPT } from '@/lib/upload-rules';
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

export type SendOutcome = 'landed' | 'diverted' | 'failed';

export interface ChatComposerProps {
  conversationId?: string;
  currentObject: ObjectPointer | null;
  value: string;
  onValueChange: (value: string) => void;
  draftReady: boolean;
  loading: boolean;
  onCancel: () => void;
  onSend: (text: string, attachments: AttachmentChipState[]) => Promise<SendOutcome>;
}

export interface ChatComposerRef {
  addFiles: (fileList: FileList | null) => void;
  focus: () => void;
}

export const ChatComposer = forwardRef<ChatComposerRef, ChatComposerProps>(function ChatComposer({
  conversationId,
  currentObject,
  value,
  onValueChange,
  draftReady,
  loading,
  onCancel,
  onSend,
}, ref) {
  const draftKey = draftStorageKey(conversationId);
  const [attachments, setAttachments] = useState<AttachmentChipState[]>(() => readChatDraft(draftKey).attachments);
  const [seenKey, setSeenKey] = useState(draftKey);
  const [uploadNotice, setUploadNotice] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [showKeyboardHint, setShowKeyboardHint] = useState(true);
  const [sendPressed, setSendPressed] = useState(false);
  const [phantomText, setPhantomText] = useState<string | null>(null);
  const attachmentsRef = useRef(attachments);
  const uploadControllers = useRef(new Map<string, AbortController>());
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const lastCompositionEnd = useRef<number | null>(null);
  const phantomTimerRef = useRef<number | null>(null);

  useImperativeHandle(ref, () => ({
    addFiles,
    focus: () => textareaRef.current?.focus(),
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
    const media = window.matchMedia('(min-width: 700px)');
    function updateKeyboardHint() {
      let shortcutsSeen = false;
      try { shortcutsSeen = localStorage.getItem('xiwen:composer-shortcuts-seen') === '1'; } catch { /* 存储不可用时仍按当前媒体状态显示。 */ }
      setShowKeyboardHint(media.matches && !shortcutsSeen);
    }
    updateKeyboardHint();
    media.addEventListener('change', updateKeyboardHint);
    window.addEventListener('storage', updateKeyboardHint);
    return () => {
      media.removeEventListener('change', updateKeyboardHint);
      window.removeEventListener('storage', updateKeyboardHint);
    };
  }, []);

  useEffect(() => {
    const controllers = uploadControllers.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
    };
  }, [draftKey]);

  useEffect(() => {
    if (!attachOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!attachRef.current?.contains(event.target as Node)) setAttachOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setAttachOpen(false);
      attachButtonRef.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [attachOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, AUTO_GROW_MAX_PX)}px`;
  }, [value]);

  // 草稿按对话分键保存；成功的发送由提交处清除。
  useEffect(() => {
    if (!draftReady) return;
    try {
      const ready = attachments
        .filter((chip) => chip.status === 'ready')
        .map(({ id, filename, mimeType, sizeBytes, text }) => ({ id, filename, mimeType, sizeBytes, text }));
      sessionStorage.setItem(draftKey, JSON.stringify({ text: value, attachments: ready }));
    } catch {
      // sessionStorage 不可用（如隐私模式）时静默降级，输入仍保留在内存中。
    }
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

    // 发送按钮按下回弹动画
    setSendPressed(true);
    window.setTimeout(() => setSendPressed(false), 150);

    // 输入框文本向上飘出效果：在清空前捕获并展示幻影文本
    const textToSend = value.trim();
    if (textToSend) {
      setPhantomText(textToSend);
      if (phantomTimerRef.current) window.clearTimeout(phantomTimerRef.current);
      phantomTimerRef.current = window.setTimeout(() => setPhantomText(null), 360);
    }

    const outcome = await onSend(value, attachments);
    // 只有响应落在发送时所属会话时才清空当前草稿；已切换或失败都保留输入。
    if (outcome === 'landed') {
      onValueChange('');
      updateAttachments(() => []);
      try { sessionStorage.removeItem(draftKey); } catch { /* 忽略 */ }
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
      {phantomText ? <p className="composer-phantom" aria-hidden="true">{phantomText}</p> : null}
      <div className="composer-row">
        <div className="composer-attach-wrap" ref={attachRef}>
          <button
            ref={attachButtonRef}
            type="button"
            className="composer-attach"
            aria-label="附件"
            aria-expanded={attachOpen}
            aria-controls="composer-attach-popover"
            onClick={() => setAttachOpen((current) => !current)}
            disabled={attachments.length >= MAX_ATTACHMENTS}
          >
            <Paperclip size={16} aria-hidden="true" />
            <span>附件</span>
          </button>
          {attachOpen ? (
            <div className="composer-attach-popover" id="composer-attach-popover" data-attach-popover>
              <p>支持 TXT、MD、DOCX、PDF 与 JPG、PNG、GIF、WEBP 图片，单个最大 5 MiB。</p>
              <p>也可以直接拖拽文件到对话区。</p>
              <button type="button" className="attach-select" onClick={() => { setAttachOpen(false); fileRef.current?.click(); }}>选择文件</button>
            </div>
          ) : null}
        </div>
        <input
          ref={fileRef}
          id="chat-attachment"
          name="attachment"
          type="file"
          hidden
          accept={UPLOAD_ACCEPT}
          multiple
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        <label htmlFor="chat-input" className="visually-hidden">输入消息</label>
        <textarea
          ref={textareaRef}
          id="chat-input"
          name="message"
          rows={1}
          enterKeyHint="enter"
          maxLength={20_000}
          value={value}
          placeholder={showKeyboardHint ? '输入问题，Enter 发送 · Shift + Enter 换行' : '输入问题，或粘贴作文、段落'}
          onChange={(event) => {
            onValueChange(event.target.value);
            if (showKeyboardHint) {
              setShowKeyboardHint(false);
              try { localStorage.setItem('xiwen:composer-shortcuts-seen', '1'); } catch { /* 输入行为不受本地存储限制影响。 */ }
            }
          }}
          onCompositionEnd={(event) => { lastCompositionEnd.current = event.timeStamp; }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (lastCompositionEnd.current !== null && Math.abs(event.timeStamp - lastCompositionEnd.current) < 50) return;
            event.currentTarget.form?.requestSubmit();
          }}
        />
        <ComposerTooltip label="Enter 发送 · Shift + Enter 换行" />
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
            <SendHorizontal size={17} aria-hidden="true" />
          </Button>
        )}
      </div>
    </form>
  );
});
