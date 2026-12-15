'use client';

import type { GradingInput } from '@/lib/grading/schema';
import { LongitudinalReportView, type LongitudinalReportViewProps } from '@/components/longitudinal-report-view';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';

export type { RevisionHistoryItem } from '@/components/revision-history';

export interface ReportViewProps extends LongitudinalReportViewProps {
  variant?: 'longitudinal' | 'workspace';
  gradingInput?: GradingInput | null;
}

export function ReportView({ variant = 'longitudinal', gradingInput = null, ...props }: ReportViewProps) {
  if (variant === 'workspace') return <ReportWorkspace {...props} gradingInput={gradingInput} />;
  return <LongitudinalReportView {...props} />;
}
