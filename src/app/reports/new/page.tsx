import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EssayComposer } from '@/components/essay-composer';
import { ReportHistory } from '@/components/report-history';
import { requireUser } from '@/lib/auth';
import { hasPilotReportAccess } from '@/lib/access/pilot';
import { listOwnedReports } from '@/lib/grading/report-list';
import { parseGradingInput } from '@/lib/grading/schema';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: '新建详细报告' };
export const dynamic = 'force-dynamic';

export default async function NewReportPage({ searchParams }: { searchParams: Promise<{ revise?: string }> }) {
  const [{ revise }, user] = await Promise.all([searchParams, requireUser()]);
  const supabase = await createSupabaseServerClient();
  const [reports, canGenerateReport] = await Promise.all([
    listOwnedReports(supabase, user.id),
    hasPilotReportAccess(user.id),
  ]);
  let initialInput;
  let initialEssayId: string | undefined;

  if (revise) {
    const { data: revision, error } = await supabase.from('essay_revisions')
      .select('id,essay_id,input').eq('id', revise).eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    if (!revision) notFound();
    initialInput = parseGradingInput(revision.input);
    initialEssayId = revision.essay_id as string;
  }

  return (
    <main className="report-new-shell" id="content" tabIndex={-1}>
      <ReportHistory reports={reports} />
      <div className="report-new-main">
        <header className="report-new-header">
          <p className="eyebrow">详细报告</p>
          <h1>{revise ? '修改并生成新一版报告' : '生成详细报告'}</h1>
          <p>{revise ? '修改正文后重新批改，原稿和原报告都会保留。' : '提交完整作文，获得总评、逐段批注和可执行的修改建议。'}</p>
        </header>
        <EssayComposer currentUserId={user.id} initialInput={initialInput} initialEssayId={initialEssayId} canGenerateReport={canGenerateReport} />
      </div>
    </main>
  );
}
