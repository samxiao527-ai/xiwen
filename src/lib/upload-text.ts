'use client';

import { compressImage } from '@/lib/image-compress';
import { getUploadValidationError, MAX_FILE_BYTES } from '@/lib/upload-rules';

export type UploadPhase = 'preparing' | 'uploading' | 'processing';

interface UploadTextOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number | undefined, phase: UploadPhase) => void;
}

function abortError(): DOMException {
  return new DOMException('上传已取消', 'AbortError');
}

function parseResponse(xhr: XMLHttpRequest): string {
  let result: { text?: unknown; error?: unknown } = {};
  try {
    result = JSON.parse(xhr.responseText) as typeof result;
  } catch {
    // 非 JSON 响应统一按请求失败处理。
  }
  if (xhr.status < 200 || xhr.status >= 300) {
    throw new Error(typeof result.error === 'string' ? result.error : '读取文件失败，请重试或直接粘贴正文');
  }
  if (typeof result.text !== 'string' || !result.text) {
    throw new Error('服务器未返回可读取的文字，请重试或直接粘贴正文');
  }
  return result.text;
}

function postFile(
  file: File,
  signal: AbortSignal | undefined,
  onProgress: UploadTextOptions['onProgress'],
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const body = new FormData();
    body.set('file', file);

    function cleanup() {
      signal?.removeEventListener('abort', onAbort);
    }

    function onAbort() {
      xhr.abort();
    }

    xhr.upload.addEventListener('progress', (event) => {
      onProgress?.(event.lengthComputable ? Math.round((event.loaded / event.total) * 100) : undefined, 'uploading');
    });
    xhr.upload.addEventListener('load', () => onProgress?.(undefined, 'processing'));
    xhr.addEventListener('load', () => {
      cleanup();
      try {
        resolve(parseResponse(xhr));
      } catch (error) {
        reject(error);
      }
    });
    xhr.addEventListener('error', () => {
      cleanup();
      reject(new Error('网络连接失败，请检查网络后重试'));
    });
    xhr.addEventListener('abort', () => {
      cleanup();
      reject(abortError());
    });

    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    onProgress?.(0, 'uploading');
    xhr.open('POST', '/api/uploads');
    xhr.send(body);
  });
}

export async function uploadText(file: File, options: UploadTextOptions = {}): Promise<string> {
  const validationError = getUploadValidationError(file);
  if (validationError) throw new Error(validationError);
  options.signal?.throwIfAborted();
  options.onProgress?.(undefined, 'preparing');
  const prepared = await compressImage(file);
  options.signal?.throwIfAborted();
  if (prepared.size > MAX_FILE_BYTES) throw new Error('文件过大，不能超过 5 MiB');
  return postFile(prepared, options.signal, options.onProgress);
}
