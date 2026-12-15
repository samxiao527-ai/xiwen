import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { extractTextFromImage } from '@/lib/ai';
import { getUploadValidationError, MAX_EXTRACTED_TEXT_LENGTH } from '@/lib/upload-rules';

export function validateUpload(file: File): void {
  const error = getUploadValidationError(file);
  if (error) throw new Error(error);
}

export async function extractUploadedText(file: File): Promise<string> {
  validateUpload(file);
  const extension = file.name.split('.').pop()!.toLowerCase();
  let text: string;
  if (extension === 'txt' || extension === 'md') {
    text = await file.text();
  } else if (extension === 'docx') {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(await file.arrayBuffer()) });
    text = result.value;
  } else if (extension === 'pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), { maxImageSize: 16_777_216 });
    if (pdf.numPages > 50) throw new Error('PDF 不能超过 50 页，请拆分后上传');
    const result = await Promise.race([
      extractText(pdf, { mergePages: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('PDF 读取超时，请粘贴作文正文')), 10_000)),
    ]);
    text = Array.isArray(result.text) ? result.text.join('\n\n') : result.text;
  } else {
    const mediaType = file.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`;
    text = await extractTextFromImage(new Uint8Array(await file.arrayBuffer()), mediaType);
  }
  const normalized = text.trim();
  if (!normalized) throw new Error('未读取到文字；请换一张清晰的图片、检查是否为空图，或直接粘贴作文正文');
  if (normalized.length > MAX_EXTRACTED_TEXT_LENGTH) throw new Error('提取文字超过 30,000 个字符，请拆分文件或减少内容后重试');
  return normalized;
}
