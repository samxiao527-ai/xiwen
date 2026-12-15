import { z } from 'zod';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { ReportAccessError, requireReportAccess } from '@/lib/entitlements/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const reportId = z.string().uuid().parse(id);
    // 付费闸门：本人 + 有效预占绑定才返回完整报告；未解锁 402，他人 404。
    await requireReportAccess(user.id, reportId);
    const detail = await getOwnedReportDetail(createSupabaseAdminClient(), user.id, reportId);
    if (!detail) return Response.json({ error: '报告不存在或无权访问' }, { status: 404 });
    return Response.json({ report: detail });
  } catch (error) {
    if (error instanceof ReportAccessError) {
      if (error.code === 'not_found') return Response.json({ error: '报告不存在或无权访问' }, { status: 404 });
      return Response.json({ error: '这份报告还未解锁。购买单篇报告或套餐后即可查看完整批改。', code: 'payment_required' }, { status: 402 });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof z.ZodError) return Response.json({ error: '报告标识格式不正确' }, { status: 400 });
    return Response.json({ error: '暂时无法读取报告，请稍后重试' }, { status: 500 });
  }
}
