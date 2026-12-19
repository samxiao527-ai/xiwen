import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ReportView } from '@/components/report-view';
import { StatusMessage } from '@/components/ui/status-message';
import { requireUser } from '@/lib/auth';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { ReportAccessError, requireReportAccess } from '@/lib/entitlements/service';
import { listReportReflectionTurns } from '@/lib/chat/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import '@/app/report-workspace.css';
import './print.css';

export const metadata: Metadata = { title: '作文批改报告' };
export const dynamic = 'force-dynamic';

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, requireUser()]);
  const admin = createSupabaseAdminClient();
  // 付费闸门：完整 report_json 只能经此服务端授权路径读取（RLS 已禁止客户端直读）。
  try {
    await requireReportAccess(user.id, id);
  } catch (error) {
    if (error instanceof ReportAccessError) {
      if (error.code === 'not_found') notFound();
      return (
        <main className="shell" id="content" tabIndex={-1}>
          <h1>这份报告还未解锁</h1>
          <StatusMessage tone="info">
            购买单篇报告（99 元）或 90 天 8 篇套餐（699 元）后即可查看完整批改、导出与报告内追问。免费答疑仍可继续。
          </StatusMessage>
          <Link className="button button-primary" href="/chat">返回对话</Link>
        </main>
      );
    }
    throw error;
  }
  const detail = await getOwnedReportDetail(admin, user.id, id);
  if (!detail) notFound();

  if (detail.status !== 'complete' || !detail.report) {
    return (
      <main className="shell" id="content" tabIndex={-1}>
        <h1>这份报告还没有完成</h1>
        <StatusMessage tone="error">{detail.status === 'failed' ? '生成结果未通过完整性校验，因此没有展示任何分数。请回到作文重试。' : '报告仍在处理，请稍后刷新。'}</StatusMessage>
        <Link className="button button-primary" href={`/reports/new?revise=${detail.revisionId}`}>返回作文重试</Link>
      </main>
    );
  }

  const reflectionTurns = detail.report.assessmentType === 'paper1'
    ? await listReportReflectionTurns(admin, user.id, detail.id)
    : [];

  return (
    <main className="shell report-shell report-shell--workspace" id="content" tabIndex={-1}>
      <ReportView variant="workspace" report={detail.report} reportId={detail.id} title={detail.title} history={detail.history} revisionId={detail.revisionId} gradingInput={detail.gradingInput} comparison={detail.comparison} reflectionTurns={reflectionTurns} />
    </main>
  );
}
