import { PayloadTooLargeError, readMultipartForm } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { extractGuidingQuestionFromText } from '@/lib/ai';
import { isMaterialPurpose, resolveMaterialMimeType } from '@/lib/grading/materials';
import { MaterialStorageError, saveMaterial } from '@/lib/material-store';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { withTokenUsageAccount } from '@/lib/token-usage/context';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { extractUploadedText, validateUpload } from '@/lib/uploads';

// 原件与 OCR 用的压缩副本可能各占 5 MiB，再加上 multipart 开销。
const MAX_MATERIAL_UPLOAD_BYTES = 12 * 1024 * 1024;
const USER_FACING_UPLOAD_ERROR = /文件格式不支持|文件为空|文件过大|不能超过|文件内容与扩展名不匹配|未读取到文字|读取超时|提取文字超过|文本编码无法识别|PDF.*页|扫描版 PDF/;

class MaterialInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MaterialInputError';
  }
}

function materialErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (USER_FACING_UPLOAD_ERROR.test(message)) {
    // 复用上传提取器的中文行动指引，但把“作文正文”换成材料场景的说法。
    return message.replaceAll('作文正文', '到对应输入框');
  }
  return toUserErrorMessage(error, 'upload').replaceAll('作文正文', '到对应输入框');
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const form = await readMultipartForm(request, MAX_MATERIAL_UPLOAD_BYTES);
    const file = form.get('file');
    if (!(file instanceof File)) return Response.json({ error: '请选择要上传的文档或图片' }, { status: 400 });
    const purpose = form.get('purpose');
    if (!isMaterialPurpose(purpose)) return Response.json({ error: '上传用途无效' }, { status: 400 });

    // 原件用于持久化与回看；OCR 可选用客户端压缩后的副本，原件字节不被替换。
    const ocrFile = form.get('ocrFile');
    const extractionFile = ocrFile instanceof File && ocrFile.size > 0 ? ocrFile : file;
    validateUpload(file);
    validateUpload(extractionFile);
    const mimeType = resolveMaterialMimeType(file.name, file.type);
    const isImage = mimeType.startsWith('image/');

    if (isImage && purpose === 'source') {
      // 原文是照片/图片时只保存原件，不走 OCR 或引导题文字分析；评分时由视觉模型直接读图。
      const bytes = new Uint8Array(await file.arrayBuffer());
      const material = await saveMaterial(createSupabaseAdminClient(), user.id, {
        bytes,
        name: file.name,
        mimeType,
        size: bytes.byteLength,
      });
      return Response.json({ material, text: '', guidingQuestion: null, guidingQuestionStatus: 'unavailable' });
    }

    if (purpose === 'essay' && !isImage) {
      return Response.json({ error: '作文正文上传仅支持 JPG、PNG、GIF、WEBP 图片' }, { status: 400 });
    }

    // 学生作文、引导题、所答题目图片必须先 OCR 成文字；失败则不保存、明确报错。
    let text: string;
    try {
      text = await withTokenUsageAccount(user.id, () => extractUploadedText(extractionFile));
    } catch (error) {
      throw new MaterialInputError(materialErrorMessage(error));
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const material = await saveMaterial(createSupabaseAdminClient(), user.id, {
      bytes,
      name: file.name,
      mimeType,
      size: bytes.byteLength,
    });

    if (purpose === 'essay') {
      return Response.json({ material, text, guidingQuestion: null, guidingQuestionStatus: 'not_found' });
    }

    // 模型提取失败不阻断上传：原件与文字已保存，前端提示手动填写引导题。
    const extraction = await withTokenUsageAccount(user.id, () => extractGuidingQuestionFromText(text, purpose));
    return Response.json({
      material,
      text,
      guidingQuestion: extraction.guidingQuestion,
      guidingQuestionStatus: extraction.status,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '上传内容过大，文件不能超过 5 MiB' }, { status: 413 });
    if (error instanceof MaterialStorageError) return Response.json({ error: error.message }, { status: 503 });
    if (error instanceof MaterialInputError) return Response.json({ error: error.message }, { status: 400 });
    console.warn('[materials] 上传失败:', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: materialErrorMessage(error) }, { status: 400 });
  }
}
