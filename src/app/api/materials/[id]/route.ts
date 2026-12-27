import { requireUser, UnauthorizedError } from '@/lib/auth';
import { isInlineMaterial } from '@/lib/grading/materials';
import { readMaterial } from '@/lib/material-store';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function contentDisposition(name: string, inline: boolean): string {
  const fallback = name.replace(/[^\w.\-]+/g, '_').replace(/^_+|_+$/g, '') || 'material';
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return Response.json({ error: '原件不存在' }, { status: 404 });
    const material = await readMaterial(createSupabaseAdminClient(), user.id, id);
    if (!material) return Response.json({ error: '原件不存在或无权访问' }, { status: 404 });

    const inline = isInlineMaterial(material.mimeType);
    const contentType = inline ? material.mimeType : 'application/octet-stream';
    return new Response(Buffer.from(material.bytes), {
      status: 200,
      headers: {
        'content-type': contentType,
        'content-length': String(material.bytes.byteLength),
        'content-disposition': contentDisposition(material.name, inline),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    console.warn('[materials] 读取原件失败:', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: '暂时无法读取原件，请稍后重试' }, { status: 500 });
  }
}
