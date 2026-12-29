'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { describeMaterialUpload } from '@/lib/grading/material-feedback';
import { isImageMaterial, type MaterialPurpose, type MaterialRef, type MaterialUploadResult } from '@/lib/grading/materials';
import { uploadMaterial } from '@/lib/material-upload';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import type { UploadPhase } from '@/lib/upload-text';

type MaterialTone = 'success' | 'info' | 'warning' | 'error';

/**
 * 原文 / 题目输入框：输入与上传原件共用同一个书写框。
 * 上传完成后把原件留在框内作为附件条，文字由父级回填到输入框中。
 */
export function MaterialUploadField({
  id,
  purpose,
  label,
  triggerLabel,
  material = null,
  disabled = false,
  confirmBeforeUpload,
  onExtracted,
  onRemove,
  children,
}: {
  id: string;
  purpose: MaterialPurpose;
  label: string;
  triggerLabel: string;
  material?: MaterialRef | null;
  disabled?: boolean;
  confirmBeforeUpload?: () => boolean;
  onExtracted: (result: MaterialUploadResult) => boolean | void;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<'idle' | 'reading' | 'success' | 'error'>('idle');
  const [tone, setTone] = useState<MaterialTone>('info');
  const [message, setMessage] = useState('');
  const [phase, setPhase] = useState<UploadPhase>('preparing');
  const [progress, setProgress] = useState<number | undefined>();
  const [filename, setFilename] = useState('');
  const [dragging, setDragging] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onExtractedRef = useRef(onExtracted);
  const confirmRef = useRef(confirmBeforeUpload);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useLayoutEffect(() => {
    onExtractedRef.current = onExtracted;
    confirmRef.current = confirmBeforeUpload;
  }, [onExtracted, confirmBeforeUpload]);

  const reading = status === 'reading';

  async function upload(file: File | undefined) {
    if (!file || disabled || controllerRef.current) return;
    if (confirmRef.current && !confirmRef.current()) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('reading');
    setFilename(file.name);
    setPhase('preparing');
    setProgress(undefined);
    setMessage('');
    try {
      const result = await uploadMaterial(file, purpose, {
        signal: controller.signal,
        onProgress: (nextProgress, nextPhase) => {
          if (controllerRef.current !== controller) return;
          setProgress(nextProgress);
          setPhase(nextPhase);
        },
      });
      if (controllerRef.current !== controller) return;
      const accepted = onExtractedRef.current(result);
      if (accepted === false) {
        setStatus('idle');
        setTone('info');
        setMessage('已取消填入，已填写内容保持不变。');
        return;
      }
      const image = isImageMaterial(result.material);
      const feedback = describeMaterialUpload(purpose, result);
      setStatus('success');
      setTone(image ? 'success' : feedback.tone);
      // 图片原件会直接交给视觉模型，不再要求先得到 OCR 文字或手动补填。
      setMessage(image || feedback.tone === 'success' ? '' : feedback.message);
    } catch (cause) {
      if (controllerRef.current !== controller) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('error');
      setTone('error');
      setMessage(cause instanceof Error && cause.message ? cause.message : '上传失败，请重试或直接粘贴到输入框。');
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('idle');
    setTone('info');
    setMessage('');
  }

  function remove() {
    if (disabled) return;
    setStatus('idle');
    setTone('info');
    setMessage('');
    onRemove?.();
  }

  const readingLabel = phase === 'processing'
    ? '正在识别文字…'
    : phase === 'uploading' && progress !== undefined
      ? `正在上传 ${progress}%`
      : '正在准备文件…';
  const isImage = Boolean(material && material.mimeType.startsWith('image/'));

  return (
    <div
      className="material-upload essay-input"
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
    >
      {children}
      <div className="essay-input__bar">
        <input
          ref={inputRef}
          className="material-upload__input"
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
            className="essay-input__attach material-upload__trigger"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{triggerLabel}</span>
          </button>
        ) : null}
        {material && !reading ? (
          <span className="essay-file">
            {isImage
              ? <ImageIcon size={14} strokeWidth={1.9} aria-hidden="true" />
              : <FileText size={14} strokeWidth={1.9} aria-hidden="true" />}
            <a
              className="essay-file__name"
              href={`/api/materials/${material.id}`}
              target="_blank"
              rel="noopener noreferrer"
              title={material.name}
              aria-label={`查看原件 ${material.name}`}
            >
              {material.name}
            </a>
            {onRemove ? (
              <button
                type="button"
                className="essay-file__remove"
                disabled={disabled}
                aria-label={`移除附件 ${material.name}`}
                onClick={remove}
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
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
      {message && !reading ? (
        <p className={`essay-input__note is-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
