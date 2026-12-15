export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_EXTRACTED_TEXT_LENGTH = 30_000;
export const UPLOAD_ACCEPT = '.txt,.md,.docx,.pdf,.jpg,.jpeg,.png,.gif,.webp';

const extensions = ['txt', 'md', 'docx', 'pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp'] as const;

export function getUploadValidationError(file: Pick<File, 'name' | 'size'>): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || !extensions.includes(extension as typeof extensions[number])) {
    return '文件格式不支持，请使用 TXT、MD、DOCX、PDF 或 JPG、PNG、GIF、WEBP 图片';
  }
  if (file.size === 0) return '文件为空，请选择有内容的作文或图片';
  if (file.size > MAX_FILE_BYTES) return '文件过大，不能超过 5 MiB';
  return null;
}
