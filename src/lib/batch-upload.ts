export interface BatchUploadFailure {
  fileName: string;
  message: string;
}

export interface BatchUploadOutcome<T> {
  results: T[];
  failures: BatchUploadFailure[];
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** 把一次多文件识别得到的文字按选择顺序合并，去掉空段并用换行分隔。 */
export function joinRecognizedTexts(texts: string[]): string {
  return texts.map((text) => text.trim()).filter(Boolean).join('\n');
}

export function describeBatchFailures(failures: BatchUploadFailure[]): string {
  return failures.map((failure) => `${failure.fileName}（${failure.message}）`).join('；');
}

/**
 * 逐个处理选中的文件：按顺序串行上传/识别，单个文件失败不阻断后面的文件；取消时立即停止。
 */
export async function runSequentialFileUpload<T>(
  files: File[],
  upload: (file: File, index: number) => Promise<T>,
  signal?: AbortSignal,
): Promise<BatchUploadOutcome<T>> {
  const results: T[] = [];
  const failures: BatchUploadFailure[] = [];
  for (let index = 0; index < files.length; index += 1) {
    signal?.throwIfAborted();
    const file = files[index];
    try {
      results.push(await upload(file, index));
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw error;
      failures.push({
        fileName: file.name,
        message: error instanceof Error && error.message ? error.message : '识别失败',
      });
    }
  }
  return { results, failures };
}
