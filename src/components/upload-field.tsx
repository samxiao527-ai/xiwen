'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { uploadText, type UploadPhase } from '@/lib/upload-text';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import { toUserErrorMessage } from '@/lib/ui-errors';

type UploadTextHandler = (text: string) => boolean | void;

export function UploadField({
  id,
  label = '上传作文文件',
  hint = '支持 TXT、MD、DOCX、PDF 与 JPG、PNG、GIF、WEBP 图片，最大 5 MiB；图片会自动 OCR 提取文字。',
  onText,
  disabled = false,
}: {
  id: string;
  label?: string;
  hint?: string;
  onText: UploadTextHandler;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<'idle' | 'reading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [filename, setFilename] = useState('');
  const [phase, setPhase] = useState<UploadPhase>('preparing');
  const [progress, setProgress] = useState<number | undefined>();
  const controllerRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onTextRef = useRef<UploadTextHandler>(onText);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useLayoutEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  async function upload(file: File | undefined) {
    if (!file || disabled) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('reading');
    setFilename(file.name);
    setPhase('preparing');
    setProgress(undefined);
    setMessage('');
    try {
      const text = await uploadText(file, {
        signal: controller.signal,
        onProgress: (nextProgress, nextPhase) => {
          if (controllerRef.current !== controller) return;
          setProgress(nextProgress);
          setPhase(nextPhase);
        },
      });
      if (controllerRef.current !== controller) return;
      const accepted = onTextRef.current(text);
      if (accepted === false) {
        setStatus('idle');
        setMessage('已取消替换，原正文保持不变。');
        return;
      }
      setStatus('success');
      setMessage(`已读取 ${text.length} 个字符，并已填入文本框。`);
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
    setMessage('已取消上传。');
  }

  const readingLabel = phase === 'processing'
    ? '正在提取文字…'
    : phase === 'uploading' && progress !== undefined
      ? `正在上传 ${progress}%`
      : '正在准备文件…';

  return (
    <div className="upload-field">
      <label htmlFor={id}>{label}</label>
      <div className="upload-field__control">
        <input
          ref={inputRef}
          className="upload-field__input"
          id={id}
          name="file"
          type="file"
          accept={UPLOAD_ACCEPT}
          tabIndex={-1}
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = '';
          }}
          disabled={disabled || status === 'reading'}
          aria-invalid={status === 'error'}
          aria-describedby={`${id}-hint${message ? ` ${id}-message` : ''}`}
        />
        <button
          type="button"
          className="button button-secondary upload-field__button"
          disabled={disabled || status === 'reading'}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={16} aria-hidden="true" />
          {status === 'reading' ? '正在读取' : '选择文件'}
        </button>
        <span className="upload-field__filename">{filename || '未选择文件'}</span>
      </div>
      <p id={`${id}-hint`} className="field-hint">{hint}</p>
      {status === 'reading' ? (
        <div>
          <p role="status">{readingLabel}</p>
          <progress className="upload-progress" max={100} value={phase === 'uploading' ? progress : undefined} aria-label={`上传 ${filename}`} />
          <button type="button" className="chip-button" onClick={cancel}>取消上传</button>
        </div>
      ) : null}
      {message ? <p id={`${id}-message`} className={status === 'error' ? 'form-error' : status === 'success' ? 'form-success' : 'field-hint'} role={status === 'error' ? 'alert' : 'status'}>{message}</p> : null}
    </div>
  );
}
