import { z } from 'zod';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const reportId = z.string().uuid().parse(id);
    // 历史报告只校验本人所有权，不依赖当前试点生成权限；他人报告仍为 404。
    const detail = await getOwnedReportDetail(createSupabaseAdminClient(), user.id, reportId);
    if (!detail) return Response.json({ error: '报告不存在或无权访问' }, { status: 404 });
    return Response.json({ report: detail });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof z.ZodError) return Response.json({ error: '报告标识格式不正确' }, { status: 400 });
    return Response.json({ error: '暂时无法读取报告，请稍后重试' }, { status: 500 });
  }
}
