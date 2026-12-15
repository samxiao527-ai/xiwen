import type { CriterionReport } from '@/lib/grading/schema';

export const criterionTitles: Record<CriterionReport['criterion'], string> = {
  A: '理解、了解与诠释',
  B: '分析与评价',
  C: '重点和组织',
  D: '语言',
};
