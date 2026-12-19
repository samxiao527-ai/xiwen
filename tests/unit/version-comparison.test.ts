import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportView } from '@/components/report-view';
import { RevisionHistory } from '@/components/revision-history';
import type { ReportComparison } from '@/lib/grading/report-detail';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleReport } from '@/lib/sample-report';

type Criterion = 'A' | 'B' | 'C' | 'D';

function paper1Response(responseIndex: number, scoreA: number, order: Criterion[]) {
  const criteria = structuredClone(sampleReport.responses[0].criteria).map((criterion) => ({
    ...criterion,
    score: criterion.criterion === 'A' ? scoreA : 4,
    maxScore: 5,
  }));
  const byCriterion = new Map(criteria.map((criterion) => [criterion.criterion, criterion]));
  return {
    responseIndex,
    score: criteria.reduce((sum, criterion) => sum + criterion.score, 0),
    maxScore: 20,
    criteria: order.map((criterion) => byCriterion.get(criterion)!),
  };
}

function paper1Report(responseOrder: number[], criteriaOrder: Criterion[], previous = false): GradingReport {
  const responses = responseOrder.map((index) => paper1Response(index, index === 0 ? (previous ? 3 : 5) : 4, criteriaOrder));
  return {
    ...structuredClone(sampleReport), level: 'HL', maxScore: 40,
    totalScore: responses.reduce((sum, response) => sum + response.score, 0), responses,
  };
}

const currentInput: GradingInput = {
  course: 'language_literature', level: 'HL', assessmentType: 'paper1',
  responses: [
    {
      sourceText: '当前零号材料原文，足够长。', guidingQuestion: '当前零号引导题',
      content: '当前零首段，内容足够长。\n\n当前零第二段，内容足够长。\n当前零新增第三段，内容足够长。',
    },
    {
      sourceText: '当前一号材料原文，足够长。', guidingQuestion: '当前一号引导题',
      content: '当前一唯一段，内容足够长。',
    },
  ],
};

const previousInput: GradingInput = {
  course: 'language_literature', level: 'HL', assessmentType: 'paper1',
  responses: [
    {
      sourceText: '上一份零号材料原文，足够长。', guidingQuestion: '上一份零号引导题',
      content: '上一份零首段，内容足够长。\n上一份零第二段，内容足够长。',
    },
    {
      sourceText: '上一份一号材料原文，足够长。', guidingQuestion: '上一份一号引导题',
      content: '上一份一第一段，内容足够长。\n上一份一被删除后的第二段，内容足够长。',
    },
  ],
};

function renderPaper1Comparison() {
  const report = paper1Report([1, 0], ['D', 'B', 'A', 'C']);
  const previous = paper1Report([0, 1], ['C', 'A', 'D', 'B'], true);
  const comparison: ReportComparison = {
    previousReportId: 'previous-report', previousRevisionNumber: 1,
    previous: { report: previous, gradingInput: previousInput },
  };
  return renderToStaticMarkup(createElement(ReportView, {
    report, reportId: 'current-report', title: 'HL 对照', revisionId: 'revision-2',
    gradingInput: currentInput, comparison,
    history: [
      { id: 'previous-report', revisionNumber: 1, totalScore: 16, maxScore: 40, createdAt: '2026-01-01' },
      { id: 'decoy', revisionNumber: 1, totalScore: 39, maxScore: 40, createdAt: '2026-01-01' },
      { id: 'current-report', revisionNumber: 2, totalScore: report.totalScore, maxScore: 40, createdAt: '2026-01-02' },
    ],
  }));
}

describe('当前稿与上一份已解锁报告对照', () => {
  it('Paper 1 HL 按 responseIndex/criterion 对齐乱序数据，段落按原顺序取最大长度', () => {
    const html = renderPaper1Comparison();
    const response0 = html.split('data-comparison-response="0"')[1]?.split('</article>')[0] ?? '';
    const response1 = html.split('data-comparison-response="1"')[1]?.split('</article>')[0] ?? '';
    expect(response0).toContain('当前零首段');
    expect(response0).toContain('上一份零首段');
    expect(response0).not.toContain('当前一唯一段');
    expect(response0).not.toContain('上一份一第一段');
    expect(response0).toContain('data-paragraph="3"');
    expect(response0).toContain('此版无对应段落');
    expect(response1).toContain('当前一唯一段');
    expect(response1).toContain('上一份一被删除后的第二段');
    expect(response1).toContain('data-paragraph="2"');

    const criterionA = response0.split('data-criterion="A"')[1]?.split('</tr>')[0] ?? '';
    expect(criterionA).toContain('5 / 5');
    expect(criterionA).toContain('3 / 5');
    expect(criterionA).toContain('+2');
    expect(html).toContain('材料已变化，仅并列参考');
    expect(html).toContain('两版 AI 非官方评估结果');
    expect(html).not.toContain('已解决');
  });

  it('Paper 2 并列 question/works/content，材料变化仅警告且空行安全', () => {
    const current: GradingInput = {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '当前题目', works: ['当前作品甲', '作品乙'],
      content: '当前第一段，内容足够长。\n\n当前第二段，内容足够长。',
    };
    const previous: GradingInput = {
      ...current, question: '上一份题目', works: ['作品甲', '作品乙'],
      content: '上一份唯一段，内容足够长。',
    };
    const currentReport: GradingReport = {
      ...structuredClone(sampleReport), assessmentType: 'paper2', level: 'SL', maxScore: 30,
      responses: [{ ...paper1Response(0, 5, ['A', 'B', 'C', 'D']), maxScore: 30 }],
    };
    const previousReport: GradingReport = {
      ...structuredClone(sampleReport), assessmentType: 'paper2', level: 'SL', maxScore: 30,
      responses: [{ ...paper1Response(0, 3, ['D', 'C', 'B', 'A']), maxScore: 30 }],
    };
    const comparison: ReportComparison = {
      previousReportId: 'previous-report', previousRevisionNumber: 1,
      previous: { report: previousReport, gradingInput: previous },
    };
    const html = renderToStaticMarkup(createElement(ReportView, {
      report: currentReport, reportId: 'current-report', title: 'Paper 2 对照', revisionId: 'revision-2',
      gradingInput: current, comparison, history: [],
    }));
    expect(html).toContain('当前题目');
    expect(html).toContain('上一份题目');
    expect(html).toContain('当前作品甲');
    expect(html).toContain('当前第二段');
    expect(html).toContain('上一份唯一段');
    expect(html).toContain('data-paragraph="2"');
    expect(html).toContain('材料已变化，仅并列参考');
    expect(html).not.toContain('已解决');
  });
});

describe('修改轨迹分差', () => {
  const history = [
    { id: 'previous', revisionNumber: 1, totalScore: 18, maxScore: 30, createdAt: '2026-01-01' },
    { id: 'decoy', revisionNumber: 1, totalScore: 99, maxScore: 30, createdAt: '2026-01-02' },
    { id: 'current', revisionNumber: 2, totalScore: 20, maxScore: 30, createdAt: '2026-01-03' },
  ];

  it('使用 comparison 的 previousReportId，而非相邻 history 项', () => {
    const html = renderToStaticMarkup(createElement(RevisionHistory, {
      reportId: 'current', totalScore: 20, history, previousReportId: 'previous',
    }));
    expect(html).toContain('比上一稿 +2 分');
    expect(html).not.toContain('-79');
  });

  it('没有合格上一项时不显示分差', () => {
    const html = renderToStaticMarkup(createElement(RevisionHistory, {
      reportId: 'current', totalScore: 20, history, previousReportId: null,
    }));
    expect(html).not.toContain('比上一稿');
  });
});
