import type { Metadata } from 'next';
import { ReportView } from '@/components/report-view';
import { sampleGradingInput, sampleReport, SAMPLE_REPORT_TITLE } from '@/lib/sample-report';
import '@/app/report-workspace.css';
import '../reports/[id]/print.css';

export const metadata: Metadata = { title: '样例报告' };

// 公开样例：不校验登录，用一份虚构作文的批改报告展示产品效果。
export default function SampleReportPage() {
  return (
    <main className="shell report-shell report-shell--workspace" id="content" tabIndex={-1}>
      <p className="sample-banner">
        这是一份样例报告，作文为虚构，仅用于演示报告效果。详细批改目前面向机构试点账号开放。
      </p>
      <ReportView
        variant="workspace"
        gradingInput={sampleGradingInput}
        report={sampleReport}
        reportId="sample"
        title={SAMPLE_REPORT_TITLE}
        history={[]}
        revisionId="sample"
        sample
      />
    </main>
  );
}
