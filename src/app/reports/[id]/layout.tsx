import { ReportHistory } from '@/components/report-history';
import { requireUser } from '@/lib/auth';
import { listOwnedReports } from '@/lib/grading/report-list';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function ReportDetailLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, requireUser()]);
  const supabase = await createSupabaseServerClient();
  const reports = await listOwnedReports(supabase, user.id);
  return <div className="report-detail-shell">{children}<ReportHistory reports={reports} activeId={id} /></div>;
}
