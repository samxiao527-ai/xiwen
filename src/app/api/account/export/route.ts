import { z } from 'zod';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { buildExportDownload, createAccountExport, ExportExpiredError, ExportNotFoundError } from '@/lib/account/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function POST() {
  try {
    const user = await requireUser();
    const { exportId, expiresAt } = await createAccountExport(createSupabaseAdminClient(), user.id);
    return Response.json({
      exportId,
      downloadUrl: `/api/account/export?id=${exportId}`,
      expiresAt,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    return Response.json({ error: '暂时无法创建导出，请稍后重试' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const id = z.string().uuid().parse(new URL(request.url).searchParams.get('id'));
    const payload = await buildExportDownload(createSupabaseAdminClient(), id, user.id, user.email ?? '');
    const date = payload.exportedAt.slice(0, 10).replaceAll('-', '');
    return Response.json(payload, {
      headers: {
        'content-disposition': `attachment; filename="lexora-export-${date}.json"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof z.ZodError) return Response.json({ error: '导出标识格式不正确' }, { status: 400 });
    if (error instanceof ExportNotFoundError) return Response.json({ error: error.message }, { status: 404 });
    if (error instanceof ExportExpiredError) return Response.json({ error: error.message }, { status: 410 });
    return Response.json({ error: '暂时无法下载导出，请稍后重试' }, { status: 500 });
  }
}
