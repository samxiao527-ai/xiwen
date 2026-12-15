'use client';

import type { UploadPhase } from '@/lib/upload-text';

export interface AttachmentChipState {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: 'uploading' | 'ready' | 'error';
  text?: string;
  error?: string;
  file?: File;
  progress?: number;
  phase?: UploadPhase;
}

export function AttachmentChip({ chip, onRemove, onRetry }: { chip: AttachmentChipState; onRemove: () => void; onRetry: () => void }) {
  const uploadingLabel = chip.phase === 'processing'
    ? '正在提取文字…'
    : chip.phase === 'uploading' && chip.progress !== undefined
      ? `正在上传 ${chip.progress}%`
      : '正在准备文件…';
  return (
    <li className={`attachment-chip attachment-${chip.status}`}>
      <span className="chip-name">{chip.filename}</span>
      {chip.status === 'uploading' ? (
        <>
          <span className="chip-status">{uploadingLabel}</span>
          <progress className="upload-progress" max={100} value={chip.phase === 'uploading' ? chip.progress : undefined} aria-label={`上传 ${chip.filename}`} />
        </>
      ) : null}
      {chip.status === 'ready' ? <span className="chip-status chip-ok" role="status">已读取 {chip.text?.length ?? 0} 个字符</span> : null}
      {chip.status === 'error' ? <span className="chip-status chip-error" role="alert">{chip.error ?? '读取失败，请重试或直接粘贴正文'}</span> : null}
      <span className="chip-actions">
        {chip.status === 'error' && chip.file ? (
          <button type="button" className="chip-button" aria-label={`重试上传 ${chip.filename}`} onClick={onRetry}>重试上传</button>
        ) : null}
        <button type="button" className="chip-button" aria-label={chip.status === 'uploading' ? `取消上传 ${chip.filename}` : `移除附件 ${chip.filename}`} onClick={onRemove}>
          {chip.status === 'uploading' ? '取消上传' : '移除'}
        </button>
      </span>
    </li>
  );
}
