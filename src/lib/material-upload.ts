'use client';

import { z } from 'zod';
import { compressImage } from '@/lib/image-compress';
import { materialRefSchema, type MaterialPurpose, type MaterialUploadResult } from '@/lib/grading/materials';
import { getUploadValidationError, MAX_FILE_BYTES } from '@/lib/upload-rules';
import type { UploadPhase } from '@/lib/upload-text';

export interface MaterialUploadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number | undefined, phase: UploadPhase) => void;
}

const materialUploadResponseSchema = z.object({
  material: materialRefSchema,
  text: z.string(),
  guidingQuestion: z.string().nullable(),
  guidingQuestionStatus: z.enum(['extracted', 'not_found', 'unavailable']),
});

function abortError(): DOMException {
  return new DOMException('上传已取消', 'AbortError');
}

function parseResponse(xhr: XMLHttpRequest): MaterialUploadResult {
  let raw: { error?: unknown } = {};
  try {
    raw = JSON.parse(xhr.responseText) as typeof raw;
  } catch {
    // 非 JSON 响应统一按请求失败处理。
  }
  if (xhr.status < 200 || xhr.status >= 300) {
    throw new Error(typeof raw.error === 'string' && raw.error ? raw.error : '上传失败，请重试或直接粘贴到输入框');
  }
  const parsed = materialUploadResponseSchema.safeParse(raw);
  if (!parsed.success) throw new Error('服务器返回的原件信息不完整，请重试');
  return parsed.data;
}

function postMaterial(
  original: File,
  prepared: File,
  purpose: MaterialPurpose,
  signal: AbortSignal | undefined,
  onProgress: MaterialUploadOptions['onProgress'],
): Promise<MaterialUploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const body = new FormData();
    // 原件用于保存与回看；OCR 使用压缩副本时另附 ocrFile，不替换原件。
    body.set('file', original);
    if (prepared !== original) body.set('ocrFile', prepared);
    body.set('purpose', purpose);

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
    xhr.open('POST', '/api/materials');
    xhr.send(body);
  });
}

export async function uploadMaterial(
  file: File,
  purpose: MaterialPurpose,
  options: MaterialUploadOptions = {},
): Promise<MaterialUploadResult> {
  const validationError = getUploadValidationError(file);
  if (validationError) throw new Error(validationError.replace('作文', '文档'));
  options.signal?.throwIfAborted();
  options.onProgress?.(undefined, 'preparing');
  const prepared = await compressImage(file);
  options.signal?.throwIfAborted();
  if (prepared.size > MAX_FILE_BYTES) throw new Error('文件过大，不能超过 5 MiB');
  return postMaterial(file, prepared, purpose, options.signal, options.onProgress);
}
