import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ReportView } from '@/components/report-view';
import { StatusMessage } from '@/components/ui/status-message';
import { requireUser } from '@/lib/auth';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { listReportReflectionTurns } from '@/lib/chat/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import '@/app/report-workspace.css';
import './print.css';

export const metadata: Metadata = { title: '作文批改报告' };
export const dynamic = 'force-dynamic';

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, requireUser()]);
  const admin = createSupabaseAdminClient();
  // 历史报告只校验本人所有权，不依赖当前试点生成权限；他人报告仍为 404。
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
