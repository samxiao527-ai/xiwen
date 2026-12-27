import mammoth from 'mammoth';
import { extractText, getDocumentProxy, renderPageAsImage } from 'unpdf';
import { extractTextFromImage } from '@/lib/ai';
import { getUploadValidationError, MAX_EXTRACTED_TEXT_LENGTH } from '@/lib/upload-rules';

type BinaryKind = 'png' | 'jpg' | 'gif' | 'webp' | 'pdf' | 'zip';

const INVALID_TEXT_ERROR = '文本编码无法识别或文件已损坏，请另存为 UTF-8、UTF-16 或 GBK/GB18030 后重试';
const MAX_SCANNED_PDF_OCR_PAGES = 10;

export function validateUpload(file: File): void {
  const error = getUploadValidationError(file);
  if (error) throw new Error(error);
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function sniffBinaryKind(bytes: Uint8Array): BinaryKind | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'gif';
  if (bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'zip';
  return null;
}

function assertContentMatchesExtension(extension: string, bytes: Uint8Array): void {
  const actual = sniffBinaryKind(bytes);
  if (!actual) return;
  const expected = extension === 'docx' ? 'zip'
    : extension === 'pdf' ? 'pdf'
      : extension === 'jpeg' ? 'jpg'
        : ['png', 'jpg', 'gif', 'webp'].includes(extension) ? extension
          : null;
  if (!expected || actual !== expected) throw new Error('文件内容与扩展名不匹配，请检查文件格式后重新上传');
}

function tryDecode(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function bomEncoding(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return 'utf-8';
  if (startsWith(bytes, [0xff, 0xfe])) return 'utf-16le';
  if (startsWith(bytes, [0xfe, 0xff])) return 'utf-16be';
  return null;
}

function likelyUtf16Encoding(bytes: Uint8Array): string | null {
  if (bytes.length < 2 || bytes.length % 2 !== 0) return null;
  let zeroAtEven = 0;
  let zeroAtOdd = 0;
  for (let index = 0; index < bytes.length; index += 2) {
    if (bytes[index] === 0) zeroAtEven += 1;
    if (bytes[index + 1] === 0) zeroAtOdd += 1;
  }
  if (zeroAtEven === zeroAtOdd) return null;
  return zeroAtEven > zeroAtOdd ? 'utf-16be' : 'utf-16le';
}

function decodedTextScore(text: string): number {
  const characters = Array.from(text.slice(0, 4096));
  if (characters.length === 0) return 0;
  let score = 0;
  let asciiCount = 0;
  let hasWhitespace = false;
  for (const character of characters) {
    const code = character.codePointAt(0)!;
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) score -= 4;
    else if (code >= 0x4e00 && code <= 0x9fff) score += 3;
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      // ASCII 字母与 CJK 同分：紧凑 ASCII 乱码候选（如 UTF-16 中文的误解码）
      // 平均分必然低于真实中文（参杂数字/符号），不会靠字母权重压过正确解码。
      score += 3;
      asciiCount += 1;
    } else if (code >= 0x30 && code <= 0x39) {
      score += 2;
      asciiCount += 1;
    } else if (/^[\p{L}\p{N}]$/u.test(character)) score += 1;
    else if (code >= 0x20 && code <= 0x7e) {
      // 可打印 ASCII（含 #、*、> 等 Markdown 符号）
      score += 1;
      asciiCount += 1;
      if (code === 0x20) hasWhitespace = true;
    } else if (/^[\s!"'(),.;:—–\-?…·《》〈〉「」『』（）【】，。；：、？！“”‘’]$/u.test(character)) {
      score += 1;
      if (/\s/.test(character)) hasWhitespace = true;
    } else if (
      (code >= 0x0400 && code <= 0x04ff) // 西里尔等明显外文字母
      || (code >= 0xe000 && code <= 0xf8ff) // 私用区
      || (code >= 0xff00 && code <= 0xffef) // 全角符号，通常是误判产物
    ) score -= 2;
  }
  // 含空白的英文作文给额外加分，确保胜过 UTF-16 误解码出的紧凑 CJK；
  // 无空白的紧凑 ASCII 与中文同分时按候选顺序归 UTF-8。
  if (characters.length >= 4 && asciiCount / characters.length > 0.95 && hasWhitespace) score += asciiCount * 2;
  return score / characters.length;
}

function decodePlainText(bytes: Uint8Array): string {
  const bom = bomEncoding(bytes);
  if (bom) {
    const decoded = tryDecode(bytes, bom);
    if (decoded === null) throw new Error(INVALID_TEXT_ERROR);
    return decoded;
  }

  // 无 BOM 时先用 NUL 的字节位置锁定常见 UTF-16（英文 UTF-16 文本必有大量 NUL）。
  const likelyUtf16 = likelyUtf16Encoding(bytes);
  if (likelyUtf16) {
    const decoded = tryDecode(bytes, likelyUtf16);
    if (decoded !== null) return decoded;
  }

  // 其余字节可能同时被多种编码合法解码（如 GBK「小时」、UTF-16LE「好学」也是合法 UTF-8），
  // 不再「UTF-8 成功即返回」，而是比较全部候选的可读性打分。
  const candidates: Array<[string, string]> = [
    ['utf-8', 'utf-8'],
    ['gb18030', 'gb18030'],
  ];
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    candidates.push(['utf-16le', 'utf-16le'], ['utf-16be', 'utf-16be']);
  }
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const [label] of candidates) {
    const candidate = tryDecode(bytes, label);
    if (candidate === null) continue;
    const score = decodedTextScore(candidate);
    // 同分时优先排在前面的编码（UTF-8 > GB18030 > UTF-16LE > UTF-16BE），保证英文 ASCII 稳定。
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (best === null) throw new Error(INVALID_TEXT_ERROR);
  return best;
}

function emptyExtractionMessage(extension: string): string {
  if (extension === 'txt' || extension === 'md') {
    return '未读取到文字；TXT/MD 文件可能为空或仅包含空白，请检查文件或直接粘贴作文正文';
  }
  if (extension === 'docx') return '未读取到文字；DOCX 中没有可提取的正文，请检查文件或直接粘贴作文正文';
  if (extension === 'pdf') return '未读取到文字；PDF 可能是扫描件，请粘贴作文正文或上传清晰图片';
  return '未读取到文字；请换一张清晰的图片、检查是否为空图，或直接粘贴作文正文';
}

/**
 * 扫描版 PDF 没有文字层：把每页渲染成图片后交给视觉模型 OCR。
 * 渲染依赖 @napi-rs/canvas（unpdf 的可选 peer）；测试环境未提供渲染器时返回空串，
 * 由调用方沿用“PDF 可能是扫描件”的行动指引。
 */
async function ocrScannedPdf(pdf: Awaited<ReturnType<typeof getDocumentProxy>>): Promise<string> {
  if (typeof renderPageAsImage !== 'function') return '';
  if (pdf.numPages > MAX_SCANNED_PDF_OCR_PAGES) {
    throw new Error(`PDF 为扫描件且超过 ${MAX_SCANNED_PDF_OCR_PAGES} 页，请拆分后上传，或直接上传清晰的页面图片`);
  }
  const pages: string[] = [];
  let renderedAny = false;
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    let imageBytes: Uint8Array;
    try {
      imageBytes = await renderPageAsImage(pdf, pageNumber, {
        scale: 1.6,
        format: 'jpeg',
        quality: 0.9,
        canvasImport: () => import('@napi-rs/canvas'),
      });
    } catch (error) {
      console.warn('[uploads] 扫描版 PDF 页面渲染失败:', error instanceof Error ? error.message : String(error));
      if (!renderedAny) return '';
      break;
    }
    if (!imageBytes || imageBytes.byteLength === 0) continue;
    renderedAny = true;
    let pageText: string;
    try {
      pageText = await extractTextFromImage(imageBytes, 'image/jpeg');
    } catch {
      throw new Error('扫描版 PDF 的文字识别暂时失败，请稍后重试，或将页面截图后上传图片');
    }
    if (pageText.trim()) pages.push(pageText.trim());
  }
  return pages.join('\n\n');
}

export async function extractUploadedText(file: File): Promise<string> {
  validateUpload(file);
  const extension = file.name.split('.').pop()!.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  assertContentMatchesExtension(extension, bytes);

  let text: string;
  if (extension === 'txt' || extension === 'md') {
    text = decodePlainText(bytes);
  } else if (extension === 'docx') {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    text = result.value;
  } else if (extension === 'pdf') {
    const pdf = await getDocumentProxy(bytes, { maxImageSize: 16_777_216 });
    if (pdf.numPages > 50) throw new Error('PDF 不能超过 50 页，请拆分后上传');
    const result = await Promise.race([
      extractText(pdf, { mergePages: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('PDF 读取超时，请粘贴作文正文')), 10_000)),
    ]);
    text = Array.isArray(result.text) ? result.text.join('\n\n') : result.text;
    if (!text.trim()) text = await ocrScannedPdf(pdf);
  } else {
    const mediaType = file.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`;
    text = await extractTextFromImage(bytes, mediaType);
  }
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) throw new Error(emptyExtractionMessage(extension));
  if (normalized.length > MAX_EXTRACTED_TEXT_LENGTH) throw new Error('提取文字超过 30,000 个字符，请拆分文件或减少内容后重试');
  return normalized;
}
