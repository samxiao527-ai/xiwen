import type { AssessmentType } from '@/lib/domain';

export interface SyllabusAcceptanceCase {
  question: string;
  expected: string[];
  assessmentType: AssessmentType;
  criteria: Array<'A' | 'B' | 'C' | 'D'>;
  pageStart: number;
  pageEnd: number;
}

export const SYLLABUS_ACCEPTANCE_CASES: SyllabusAcceptanceCase[] = [
  { question: 'Paper 2 Criterion C 满分是多少？', expected: ['重点和组织', '5 分', '总分 30 分'], assessmentType: 'paper2', criteria: ['C'], pageStart: 60, pageEnd: 61 },
  { question: 'Paper 2 Criterion A 满分是多少？', expected: ['了解、理解和诠释', '10 分'], assessmentType: 'paper2', criteria: ['A'], pageStart: 58, pageEnd: 59 },
  { question: 'Paper 2 Criterion B 满分是多少？', expected: ['分析与评价', '10 分'], assessmentType: 'paper2', criteria: ['B'], pageStart: 59, pageEnd: 60 },
  { question: 'Paper 2 Criterion D 满分是多少？', expected: ['语言', '5 分'], assessmentType: 'paper2', criteria: ['D'], pageStart: 61, pageEnd: 62 },
  { question: 'Paper 2 总分是多少？', expected: ['四项', '30 分'], assessmentType: 'paper2', criteria: ['A', 'B', 'C', 'D'], pageStart: 58, pageEnd: 62 },
  { question: 'Paper 2 有几项评分标准？', expected: ['四项', 'A/B/C/D'], assessmentType: 'paper2', criteria: ['A', 'B', 'C', 'D'], pageStart: 58, pageEnd: 62 },
  { question: 'Paper 1 Criterion A 的名称是什么？', expected: ['理解与诠释'], assessmentType: 'paper1', criteria: ['A'], pageStart: 53, pageEnd: 54 },
  { question: 'Paper 1 Criterion B 的名称是什么？', expected: ['分析与评价'], assessmentType: 'paper1', criteria: ['B'], pageStart: 55, pageEnd: 55 },
  { question: 'Paper 1 Criterion C 的名称是什么？', expected: ['重点和组织'], assessmentType: 'paper1', criteria: ['C'], pageStart: 55, pageEnd: 56 },
  { question: 'Paper 1 Criterion D 的名称是什么？', expected: ['语言'], assessmentType: 'paper1', criteria: ['D'], pageStart: 56, pageEnd: 57 },
  { question: 'Paper 1 Criterion A 几分？', expected: ['满分 5 分'], assessmentType: 'paper1', criteria: ['A'], pageStart: 53, pageEnd: 54 },
  { question: 'Paper 1 Criterion B 几分？', expected: ['满分 5 分'], assessmentType: 'paper1', criteria: ['B'], pageStart: 55, pageEnd: 55 },
  { question: 'Paper 1 Criterion C 几分？', expected: ['满分 5 分'], assessmentType: 'paper1', criteria: ['C'], pageStart: 55, pageEnd: 56 },
  { question: 'Paper 1 Criterion D 几分？', expected: ['满分 5 分'], assessmentType: 'paper1', criteria: ['D'], pageStart: 56, pageEnd: 57 },
  { question: 'SL Paper 1 总分是多少？', expected: ['20 分'], assessmentType: 'paper1', criteria: ['A', 'B', 'C', 'D'], pageStart: 53, pageEnd: 57 },
  { question: 'HL Paper 1 总分是多少？', expected: ['40 分', '两篇'], assessmentType: 'paper1', criteria: ['A', 'B', 'C', 'D'], pageStart: 53, pageEnd: 57 },
  { question: 'HL Paper 1 每篇应答满分是多少？', expected: ['每篇', '20 分'], assessmentType: 'paper1', criteria: ['A', 'B', 'C', 'D'], pageStart: 53, pageEnd: 57 },
  { question: 'Paper 1 Criterion C 在考纲第几页？', expected: ['55–56'], assessmentType: 'paper1', criteria: ['C'], pageStart: 55, pageEnd: 56 },
  { question: 'Paper 2 Criterion D 的页码是什么？', expected: ['61–62'], assessmentType: 'paper2', criteria: ['D'], pageStart: 61, pageEnd: 62 },
  { question: 'Paper 2 Criterion A 的 9–10 分档有什么要求？', expected: ['深刻的了解和理解', '59'], assessmentType: 'paper2', criteria: ['A'], pageStart: 58, pageEnd: 59 },
];
