'use client';

import type { GradingInput } from '@/lib/grading/schema';
import type { ReportComparison } from '@/lib/grading/report-detail';
import { LongitudinalReportView, type LongitudinalReportViewProps } from '@/components/longitudinal-report-view';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';
import type { ReportReflectionTurn } from '@/components/report-workspace/reflection-panel';
import { VersionComparison } from '@/components/version-comparison';

export type { RevisionHistoryItem } from '@/components/revision-history';

export interface ReportViewProps extends LongitudinalReportViewProps {
  variant?: 'longitudinal' | 'workspace';
  gradingInput?: GradingInput | null;
  comparison?: ReportComparison | null;
  reflectionTurns?: ReportReflectionTurn[];
}

export function ReportView({
  variant = 'longitudinal', gradingInput = null, comparison = null, reflectionTurns = [], ...props
}: ReportViewProps) {
  return (
    <>
      {variant === 'workspace'
        ? <ReportWorkspace {...props} gradingInput={gradingInput} comparison={comparison} reflectionTurns={reflectionTurns} />
        : <LongitudinalReportView {...props} comparison={comparison} />}
      <VersionComparison current={gradingInput} report={props.report} comparison={comparison} />
    </>
  );
}
