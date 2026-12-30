'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { isImageFile } from '@/lib/image-compress';
import { describeBatchFailures, joinRecognizedTexts, runSequentialFileUpload } from '@/lib/batch-upload';
import type { MaterialRef } from '@/lib/grading/materials';
import { uploadMaterial } from '@/lib/material-upload';
import { uploadText, type UploadPhase } from '@/lib/upload-text';
import { UPLOAD_ACCEPT } from '@/lib/upload-rules';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { UploadProgressBar } from '@/components/upload-progress';

type UploadTextHandler = (text: string, material?: MaterialRef, materials?: MaterialRef[]) => boolean | void;

interface RecognizedTextFile {
  name: string;
  isImage: boolean;
}

interface UploadedTextItem {
  file: File;
  text: string;
  material?: MaterialRef;
}

interface BatchState {
  index: number;
  total: number;
  fileName: string;
}

/**
 * 作文正文输入框：上传入口坐在同一个书写框底部。
 * 拖入、粘贴图片/文件或点击“上传作文”都会识别文字并填入上方文本框；一次可选/拖多个文件，按顺序合并。
 */
export function InlineTextUpload({
  id,
  label = '上传作文文件',
  triggerLabel = '上传作文',
  materials,
  textLength,
  onText,
  onRemove,
  disabled = false,
  children,
}: {
  id: string;
  label?: string;
  triggerLabel?: string;
  /** 逐张追加的作文原件列表；提供时优先展示全部已上传文件。 */
  materials?: MaterialRef[];
  /** 当前作文正文总字数，用于在多张追加后显示累计识别结果。 */
  textLength?: number;
  onText: UploadTextHandler;
  onRemove?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<'idle' | 'reading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [recognizedFiles, setRecognizedFiles] = useState<RecognizedTextFile[]>([]);
  const [charCount, setCharCount] = useState(0);
  const [phase, setPhase] = useState<UploadPhase>('preparing');
  const [progress, setProgress] = useState<number | undefined>();
  const [batch, setBatch] = useState<BatchState | null>(null);
  const [dragging, setDragging] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onTextRef = useRef<UploadTextHandler>(onText);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useLayoutEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  const reading = status === 'reading';

  async function upload(inputFiles: File[]) {
    const files = inputFiles.filter(Boolean);
    if (files.length === 0 || disabled || reading) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('reading');
    setBatch({ index: 0, total: files.length, fileName: files[0].name });
    setPhase('preparing');
    setProgress(undefined);
    setMessage('');
    setRecognizedFiles([]);
    setCharCount(0);
    try {
      const { results, failures } = await runSequentialFileUpload<UploadedTextItem>(files, async (file, index) => {
        if (controllerRef.current !== controller) throw new DOMException('上传已取消', 'AbortError');
        setBatch({ index, total: files.length, fileName: file.name });
        setPhase('preparing');
        setProgress(undefined);
        const options = {
          signal: controller.signal,
          onProgress: (nextProgress: number | undefined, nextPhase: UploadPhase) => {
            if (controllerRef.current !== controller) return;
            setProgress(nextProgress);
            setPhase(nextPhase);
          },
        };
        if (isImageFile(file)) {
          // 图片原件保存在材料库，随详细报告一起交给视觉模型直接分析；OCR 文字仅作辅助。
          const result = await uploadMaterial(file, 'essay', options);
          return { file, text: result.text, material: result.material };
        }
        const text = await uploadText(file, options);
        return { file, text };
      }, controller.signal);
      if (controllerRef.current !== controller) return;

      if (results.length === 0) {
        setStatus('error');
        setMessage(failures.length > 0 ? `识别失败：${describeBatchFailures(failures)}` : '未读取到可用的文字，请重试或直接粘贴正文。');
        return;
      }

      const text = joinRecognizedTexts(results.map((item) => item.text));
      const uploadedMaterials = results.flatMap((item) => item.material ? [item.material] : []);
      const material = uploadedMaterials[0];
      const accepted = onTextRef.current(text, material, uploadedMaterials);
      if (accepted === false) {
        setStatus('idle');
        setMessage('已取消替换，原正文保持不变。');
        return;
      }
      setCharCount(text.length);
      setRecognizedFiles(results.map((item) => ({
        name: item.material?.name ?? item.file.name,
        isImage: isImageFile(item.file),
      })));
      if (failures.length > 0) {
        setStatus('error');
        setMessage(`${failures.length} 个文件识别失败：${describeBatchFailures(failures)}。已合并其余 ${results.length} 个文件的文字。`);
      } else {
        setStatus('success');
        setMessage('');
      }
    } catch (cause) {
      if (controllerRef.current !== controller) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setStatus('error');
      setMessage(toUserErrorMessage(cause, 'upload'));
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
    setMessage('');
  }

  function dismiss() {
    setStatus('idle');
    setMessage('');
    setRecognizedFiles([]);
    setCharCount(0);
    onRemove?.();
  }

  const readingLabel = '上传中';
  const displayFiles: RecognizedTextFile[] = materials?.length
    ? materials.map((item) => ({ name: item.name, isImage: item.mimeType.startsWith('image/') }))
    : recognizedFiles;
  const shownCharCount = textLength ?? charCount;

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
        void upload(Array.from(event.dataTransfer.files ?? []));
      }}
      onPaste={(event) => {
        if (disabled || reading) return;
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return;
        event.preventDefault();
        void upload(files);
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
            className="upload-field__button essay-input__attach"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{triggerLabel}</span>
          </button>
        ) : null}
        {displayFiles.length > 0 && !reading ? (
          <span className={`essay-file${status === 'error' ? '' : ' form-success'}`} role="status">
            <span className="essay-file__list">
              {displayFiles.map((file, index) => (
                <span className="essay-file__item" key={`${file.name}-${index}`}>
                  {file.isImage
                    ? <ImageIcon size={14} strokeWidth={1.9} aria-hidden="true" />
                    : <FileText size={14} strokeWidth={1.9} aria-hidden="true" />}
                  <span className="essay-file__name" title={file.name}>{file.isImage ? `第 ${index + 1} 页` : file.name}</span>
                </span>
              ))}
            </span>
            {shownCharCount > 0 ? <span className="essay-file__meta">已读取 {shownCharCount} 个字符</span> : null}
            <button type="button" className="essay-file__remove" disabled={disabled} aria-label="移除上传结果" onClick={dismiss}>
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </span>
        ) : null}
        {reading ? (
          <div className="essay-input__reading">
            <span role="status">{readingLabel}</span>
            <UploadProgressBar
              value={phase === 'uploading' && progress !== undefined ? progress : undefined}
              label={`上传 ${batch?.fileName ?? '文件'}`}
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
