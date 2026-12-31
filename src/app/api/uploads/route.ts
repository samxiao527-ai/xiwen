import { PayloadTooLargeError, readMultipartForm } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { withTokenUsageAccount } from '@/lib/token-usage/context';
import { extractUploadedText } from '@/lib/uploads';
import { toUserErrorMessage } from '@/lib/ui-errors';

const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    // 声明头只作快速拒绝；实际读取后仍按真实字节数限制（单文件 5 MiB 由提取器复核）。
    const form = await readMultipartForm(request, MAX_UPLOAD_BYTES);
    const file = form.get('file');
    if (!(file instanceof File)) return Response.json({ error: '请选择要上传的作文文件' }, { status: 400 });
    console.log('[uploads] 接收文件:', file.name, 'type:', file.type, 'size:', file.size);
    const text = await withTokenUsageAccount(user.id, () => extractUploadedText(file));
    console.log('[uploads] 提取成功:', file.name, 'length:', text.length);
    return Response.json({ text });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '上传内容过大，文件不能超过 5 MiB' }, { status: 413 });
    console.error('[uploads] 提取失败:', error);
    return Response.json({ error: toUserErrorMessage(error, 'upload') }, { status: 400 });
  }
}
