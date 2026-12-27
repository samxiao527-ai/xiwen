'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, FileText, Image as ImageIcon, Upload, X } from 'lucide-react';
import { describeMaterialUpload } from '@/lib/grading/material-feedback';
import { formatMaterialSize, type MaterialPurpose, type MaterialRef, type MaterialUploadResult } from '@/lib/grading/materials';
import { uploadMaterial } from '@/lib/material-upload';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import type { UploadPhase } from '@/lib/upload-text';

type MaterialTone = 'success' | 'info' | 'warning' | 'error';

export function MaterialUploadField({
  id,
  purpose,
  label,
  hint,
  material = null,
  disabled = false,
  confirmBeforeUpload,
  onExtracted,
}: {
  id: string;
  purpose: MaterialPurpose;
  label: string;
  hint: string;
  material?: MaterialRef | null;
  disabled?: boolean;
  confirmBeforeUpload?: () => boolean;
  onExtracted: (result: MaterialUploadResult) => boolean | void;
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
      const feedback = describeMaterialUpload(purpose, result);
      setStatus('success');
      setTone(feedback.tone);
      setMessage(feedback.message);
    } catch (cause) {
      if (controllerRef.current !== controller) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('error');
      setTone('error');
      setMessage(cause instanceof Error && cause.message ? cause.message : '上传失败，请重试或直接粘贴到输入框');
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('idle');
    setTone('info');
    setMessage('已取消上传，已填写内容保持不变。');
  }

  const reading = status === 'reading';
  const readingLabel = phase === 'processing'
    ? '正在提取文字并识别引导题…'
    : phase === 'uploading' && progress !== undefined
      ? `正在上传 ${progress}%`
      : '正在准备文件…';
  const isImage = Boolean(material && material.mimeType.startsWith('image/'));

  return (
    <div
      className="material-upload"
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
      <button
        type="button"
        className="material-upload__trigger"
        disabled={disabled || reading}
        onClick={() => inputRef.current?.click()}
      >
        <span className="material-upload__icon" aria-hidden="true"><Upload size={18} /></span>
        <span className="material-upload__copy">
          <span className="material-upload__title">{reading ? '正在读取文档' : label}</span>
          <span className="material-upload__hint">{hint}</span>
        </span>
        <span className="material-upload__action">{reading ? '读取中…' : '选择文件'}</span>
      </button>

      {material && !reading ? (
        <div className="material-upload__saved">
          {isImage ? <ImageIcon size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
          <span className="material-upload__saved-name" title={material.name}>{material.name}</span>
          <span className="material-upload__saved-meta">原件已保存 · {formatMaterialSize(material.size)}</span>
          <a className="material-upload__view" href={`/api/materials/${material.id}`} target="_blank" rel="noopener noreferrer">
            查看原件 <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
      ) : null}

      {reading ? (
        <div className="material-upload__progress">
          <div className="material-upload__progress-head">
            <span role="status">{readingLabel}</span>
            <button type="button" className="chip-button material-upload__cancel" onClick={cancel}>
              <X size={13} aria-hidden="true" />取消上传
            </button>
          </div>
          <progress
            className="upload-progress"
            max={100}
            value={phase === 'uploading' && progress !== undefined ? progress : undefined}
            aria-label={`上传 ${filename}`}
          />
        </div>
      ) : null}

      {message ? (
        <p className={`material-upload__message is-${tone}`} role={status === 'error' ? 'alert' : 'status'}>
          {status === 'success' && tone !== 'warning' ? <CheckCircle2 size={15} aria-hidden="true" /> : null}
          {status === 'error' || tone === 'warning' ? <AlertCircle size={15} aria-hidden="true" /> : null}
          <span>{message}</span>
        </p>
      ) : null}
    </div>
  );
}
