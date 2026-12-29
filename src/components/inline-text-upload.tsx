'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { isImageFile } from '@/lib/image-compress';
import type { MaterialRef } from '@/lib/grading/materials';
import { uploadMaterial } from '@/lib/material-upload';
import { uploadText, type UploadPhase } from '@/lib/upload-text';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import { toUserErrorMessage } from '@/lib/ui-errors';

type UploadTextHandler = (text: string, material?: MaterialRef) => boolean | void;

/**
 * 作文正文输入框：上传入口坐在同一个书写框底部。
 * 拖入、粘贴图片/文件或点击“上传作文”都会识别文字并填入上方文本框。
 */
export function InlineTextUpload({
  id,
  label = '上传作文文件',
  triggerLabel = '上传作文',
  onText,
  onRemove,
  disabled = false,
  children,
}: {
  id: string;
  label?: string;
  triggerLabel?: string;
  onText: UploadTextHandler;
  onRemove?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<'idle' | 'reading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [filename, setFilename] = useState('');
  const [charCount, setCharCount] = useState(0);
  const [isImage, setIsImage] = useState(false);
  const [phase, setPhase] = useState<UploadPhase>('preparing');
  const [progress, setProgress] = useState<number | undefined>();
  const [dragging, setDragging] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onTextRef = useRef<UploadTextHandler>(onText);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useLayoutEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  const reading = status === 'reading';

  async function upload(file: File | undefined) {
    if (!file || disabled || reading) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('reading');
    setFilename(file.name);
    setPhase('preparing');
    setProgress(undefined);
    setMessage('');
    try {
      const options = {
        signal: controller.signal,
        onProgress: (nextProgress: number | undefined, nextPhase: UploadPhase) => {
          if (controllerRef.current !== controller) return;
          setProgress(nextProgress);
          setPhase(nextPhase);
        },
      };
      let text: string;
      let material: MaterialRef | undefined;
      if (isImageFile(file)) {
        // 图片原件保存在材料库，随详细报告一起交给视觉模型直接分析；OCR 文字仅作辅助。
        const result = await uploadMaterial(file, 'essay', options);
        text = result.text;
        material = result.material;
      } else {
        text = await uploadText(file, options);
      }
      if (controllerRef.current !== controller) return;
      const accepted = onTextRef.current(text, material);
      if (accepted === false) {
        setStatus('idle');
        setMessage('已取消替换，原正文保持不变。');
        return;
      }
      setCharCount(text.length);
      setIsImage(Boolean(material));
      setStatus('success');
    } catch (cause) {
      if (controllerRef.current !== controller) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('error');
      setMessage(toUserErrorMessage(cause, 'upload'));
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('idle');
    setMessage('');
  }

  function dismiss() {
    setStatus('idle');
    setMessage('');
    onRemove?.();
  }

  const readingLabel = phase === 'processing'
    ? '正在识别文字…'
    : phase === 'uploading' && progress !== undefined
      ? `正在上传 ${progress}%`
      : '正在准备文件…';

  return (
    <div
      className="upload-field essay-input"
      data-status={status}
      data-dragging={dragging || undefined}
      onDragEnter={(event) => {
        if (disabled || reading) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (disabled || reading) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (disabled || reading) return;
        void upload(event.dataTransfer.files?.[0]);
      }}
      onPaste={(event) => {
        if (disabled || reading) return;
        const file = event.clipboardData?.files?.[0];
        if (!file) return;
        event.preventDefault();
        void upload(file);
      }}
    >
      {children}
      <div className="essay-input__bar">
        <input
          ref={inputRef}
          className="upload-field__input"
          id={id}
          name="file"
          type="file"
          accept={UPLOAD_ACCEPT}
          tabIndex={-1}
          disabled={disabled || reading}
          aria-label={label}
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        {!reading ? (
          <button
            type="button"
            className="upload-field__button essay-input__attach"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{triggerLabel}</span>
          </button>
        ) : null}
        {status === 'success' && !reading ? (
          <span className="essay-file form-success" role="status">
            {isImage ? <ImageIcon size={14} strokeWidth={1.9} aria-hidden="true" /> : <FileText size={14} strokeWidth={1.9} aria-hidden="true" />}
            <span className="essay-file__name" title={filename}>{filename}</span>
            {charCount > 0 ? <span className="essay-file__meta">已读取 {charCount} 个字符</span> : null}
            <button type="button" className="essay-file__remove" disabled={disabled} aria-label="移除上传结果" onClick={dismiss}>
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </span>
        ) : null}
        {reading ? (
          <div className="essay-input__reading">
            <span role="status">{readingLabel}</span>
            <progress
              className="upload-progress"
              max={100}
              value={phase === 'uploading' && progress !== undefined ? progress : undefined}
              aria-label={`上传 ${filename}`}
            />
            <button type="button" className="essay-input__cancel" onClick={cancel}>取消</button>
          </div>
        ) : null}
      </div>
      {message ? (
        <p className={`essay-input__note${status === 'error' ? ' is-error' : ''}`} role={status === 'error' ? 'alert' : 'status'}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
