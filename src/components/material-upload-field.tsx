'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { describeBatchFailures, runSequentialFileUpload } from '@/lib/batch-upload';
import { isImageFile } from '@/lib/image-compress';
import { describeMaterialUpload } from '@/lib/grading/material-feedback';
import { aggregateMaterialUploads } from '@/lib/grading/material-batch';
import { isImageMaterial, type MaterialPurpose, type MaterialRef, type MaterialUploadResult } from '@/lib/grading/materials';
import { uploadMaterial } from '@/lib/material-upload';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import type { UploadPhase } from '@/lib/upload-text';

type MaterialTone = 'success' | 'info' | 'warning' | 'error';

interface RecognizedMaterialFile {
  id: string;
  name: string;
  mimeType: string;
}

interface UploadedMaterialItem {
  file: File;
  result: MaterialUploadResult;
}

interface BatchState {
  index: number;
  total: number;
  fileName: string;
}

/**
 * 原文 / 题目输入框：输入与上传原件共用同一个书写框。
 * 上传完成后把原件留在框内作为附件条，文字由父级回填到输入框中；一次可选/拖多个文件，按顺序合并。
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
  const [batch, setBatch] = useState<BatchState | null>(null);
  const [recognizedFiles, setRecognizedFiles] = useState<RecognizedMaterialFile[]>([]);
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

  async function upload(inputFiles: File[]) {
    const files = inputFiles.filter(Boolean);
    if (files.length === 0 || disabled || controllerRef.current) return;
    if (confirmRef.current && !confirmRef.current()) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('reading');
    setBatch({ index: 0, total: files.length, fileName: files[0].name });
    setPhase('preparing');
    setProgress(undefined);
    setMessage('');
    setRecognizedFiles([]);
    try {
      const { results, failures } = await runSequentialFileUpload<UploadedMaterialItem>(files, async (file, index) => {
        if (controllerRef.current !== controller) throw new DOMException('上传已取消', 'AbortError');
        setBatch({ index, total: files.length, fileName: file.name });
        setPhase('preparing');
        setProgress(undefined);
        // 单张原文图片仍只保存原件交给视觉模型；一次传多张原文图片时，各页先 OCR 出文字合并，
        // 否则单份 sourceFile 的现有结构会丢掉后续页面。首张原件仍作为报告附件。
        const uploadPurpose = purpose === 'source' && files.length > 1 && isImageFile(file) ? 'essay' : purpose;
        const result = await uploadMaterial(file, uploadPurpose, {
          signal: controller.signal,
          onProgress: (nextProgress, nextPhase) => {
            if (controllerRef.current !== controller) return;
            setProgress(nextProgress);
            setPhase(nextPhase);
          },
        });
        return { file, result };
      }, controller.signal);
      if (controllerRef.current !== controller) return;

      if (results.length === 0) {
        setStatus('error');
        setTone('error');
        setMessage(failures.length > 0 ? `识别失败：${describeBatchFailures(failures)}` : '上传失败，请重试或直接粘贴到输入框。');
        return;
      }

      const aggregate = aggregateMaterialUploads(purpose, results.map((item) => item.result));
      const accepted = onExtractedRef.current(aggregate);
      if (accepted === false) {
        setStatus('idle');
        setTone('info');
        setMessage('已取消填入，已填写内容保持不变。');
        return;
      }
      const image = isImageMaterial(aggregate.material);
      const feedback = describeMaterialUpload(purpose, aggregate);
      setRecognizedFiles(results.map((item) => ({
        id: item.result.material.id,
        name: item.result.material.name,
        mimeType: item.result.material.mimeType,
      })));
      if (failures.length > 0) {
        setStatus('error');
        setTone('error');
        setMessage(`${failures.length} 个文件识别失败：${describeBatchFailures(failures)}。已合并其余 ${results.length} 个文件。${image || feedback.tone === 'success' ? '' : feedback.message}`);
      } else {
        setStatus('success');
        setTone(image ? 'success' : feedback.tone);
        // 图片原件会直接交给视觉模型，不再要求先得到 OCR 文字或手动补填。
        setMessage(image || feedback.tone === 'success' ? '' : feedback.message);
      }
    } catch (cause) {
      if (controllerRef.current !== controller) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('error');
      setTone('error');
      setMessage(cause instanceof Error && cause.message ? cause.message : '上传失败，请重试或直接粘贴到输入框。');
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBatch(null);
      }
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBatch(null);
    setStatus('idle');
    setTone('info');
    setMessage('');
  }

  function remove() {
    if (disabled) return;
    setStatus('idle');
    setTone('info');
    setMessage('');
    setRecognizedFiles([]);
    onRemove?.();
  }

  const readingLabel = batch && batch.total > 1
    ? phase === 'processing'
      ? `正在识别第 ${batch.index + 1}/${batch.total} 个…`
      : phase === 'uploading' && progress !== undefined
        ? `正在上传第 ${batch.index + 1}/${batch.total} 个 ${progress}%`
        : `正在准备第 ${batch.index + 1}/${batch.total} 个…`
    : phase === 'processing'
      ? '正在识别文字…'
      : phase === 'uploading' && progress !== undefined
        ? `正在上传 ${progress}%`
        : '正在准备文件…';

  const displayFiles: RecognizedMaterialFile[] = recognizedFiles.length > 0
    ? recognizedFiles
    : material
      ? [{ id: material.id, name: material.name, mimeType: material.mimeType }]
      : [];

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
        void upload(Array.from(event.dataTransfer.files ?? []));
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
          multiple
          tabIndex={-1}
          disabled={disabled || reading}
          aria-label={label}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void upload(files);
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
        {displayFiles.length > 0 && !reading ? (
          <span className="essay-file">
            <span className="essay-file__list">
              {displayFiles.map((file) => (
                <span className="essay-file__item" key={file.id}>
                  {file.mimeType.startsWith('image/')
                    ? <ImageIcon size={14} strokeWidth={1.9} aria-hidden="true" />
                    : <FileText size={14} strokeWidth={1.9} aria-hidden="true" />}
                  <a
                    className="essay-file__name"
                    href={`/api/materials/${file.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={file.name}
                    aria-label={`查看原件 ${file.name}`}
                  >
                    {file.name}
                  </a>
                </span>
              ))}
            </span>
            {onRemove ? (
              <button
                type="button"
                className="essay-file__remove"
                disabled={disabled}
                aria-label={`移除附件 ${displayFiles[0].name}`}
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
              aria-label={`上传 ${batch?.fileName ?? '文件'}`}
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
