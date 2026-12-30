import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportPrintContent } from '@/components/report-workspace/report-print-content';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';

function renderPrint(report: GradingReport, input: GradingInput | null) {
  return renderToStaticMarkup(createElement(ReportPrintContent, { report, input, title: '打印测试报告' }));
}

function withoutSourceEvidence(): GradingReport {
  const legacy = structuredClone(sampleReport);
  for (const response of legacy.responses) {
    for (const criterion of response.criteria) delete criterion.sourceEvidence;
  }
  for (const suggestion of legacy.suggestions) delete suggestion.sourceEvidence;
  return legacy;
}

describe('详细报告打印内容', () => {
  it('打印保留原文与学生稿，反馈直接给评分依据、改法与官方出处，不再输出原文引证', () => {
    const html = renderPrint(sampleReport, sampleGradingInput);
    expect(html.split('class="report-print__source"')).toHaveLength(2);
    expect(html).toContain('class="report-print__source-paragraph"');
    expect(html).toContain('>学生稿</h2>');
    expect(html).not.toContain('report-workspace__locate');
    expect(html).not.toContain('report-print__evidence');
    expect(html).not.toContain('被分析原文引证');
    expect(html).not.toContain('学生稿引证');
    expect(html).not.toContain('定位原文');
    expect(html).not.toContain('定位学生稿');
    expect(html).toContain('report-print__overall-evaluation');
    expect(html).toContain(sampleReport.overallEvaluation!);
    expect(html).toContain('提升方向：');
    expect((html.match(/class="report-print__annotation"/g) ?? []).length).toBe(8);
    expect(html).toContain('属于“贴标签”式分析');

    for (const criterion of sampleReport.responses[0].criteria) {
      expect(html).toContain(criterion.reason);
    }
    expect(html).toContain('亮点：准确把握叙述者情感变化；能联系标题与结尾呼应');
    expect(html).not.toContain('出处');
    expect(html).not.toContain('官方评分标准');
    expect(html).not.toContain('citation-links');
    for (const suggestion of sampleReport.suggestions) {
      expect(html).toContain(suggestion.problem);
      expect(html).toContain(`具体改法：${suggestion.action}`);
    }
  });

  it('HL 打印完整输出两篇原文与各自反馈，不依赖当前屏幕应答', () => {
    if (sampleGradingInput.assessmentType !== 'paper1') throw new Error('样例类型错误');
    const input = structuredClone(sampleGradingInput);
    input.level = 'HL';
    input.responses.push({
      ...structuredClone(input.responses[0]),
      sourceText: '第二篇独有原文：潮声穿过空屋，叙述者终于停下。',
      guidingQuestion: '第二篇引导题',
    });
    const report = structuredClone(sampleReport);
    report.level = 'HL';
    report.totalScore = 28;
    report.maxScore = 40;
    const second = structuredClone(report.responses[0]);
    second.responseIndex = 1;
    for (const criterion of second.criteria) {
      criterion.sourceEvidence = { paragraph: 1, excerpt: '潮声穿过空屋' };
    }
    report.responses.push(second);
    report.suggestions.push({
      ...structuredClone(sampleReport.suggestions[0]),
      responseIndex: 1,
      sourceEvidence: { paragraph: 1, excerpt: '叙述者终于停下' },
    });

    const html = renderPrint(report, input);
    expect(html.split('class="report-print__source"')).toHaveLength(3);
    expect(html).toContain(input.responses[0].sourceText);
    expect(html).toContain(input.responses[1].sourceText);
    expect(html).toContain('第二篇独有原文：潮声穿过空屋，叙述者终于停下。');
    expect(html).not.toContain('被分析原文引证');
    expect(html).not.toContain('第 1 段：“叙述者终于停下”');
    expect(html.split('class="report-print__response"')).toHaveLength(3);
  });

  it('旧报告缺少原文引证字段时不打印降级提示，缺 gradingInput 时仍保留全部反馈', () => {
    const legacy = withoutSourceEvidence();
    const legacyHtml = renderPrint(legacy, sampleGradingInput);
    expect(legacyHtml).not.toContain('旧报告未保存原文引证');
    expect(legacyHtml).not.toContain('report-print__evidence');
    expect(legacyHtml).toContain(legacy.responses[0].criteria[0].reason);
    expect(legacyHtml).toContain(legacy.suggestions[0].action);
    expect(legacyHtml).not.toContain('undefined');

    const noInput = renderPrint(sampleReport, null);
    expect(noInput).toContain('被分析原文暂不可用');
    expect(noInput).toContain('学生稿暂不可用');
    expect(noInput).toContain(sampleReport.suggestions[0].action);
    expect(noInput).not.toContain('被分析原文引证');
  });

  it('Paper 2 打印不虚构被分析原文区', () => {
    const report: GradingReport = {
      ...structuredClone(sampleReport),
      assessmentType: 'paper2',
      suggestions: sampleReport.suggestions.map(({ responseIndex, paragraph, problem, action }) => ({ responseIndex, paragraph, problem, action })),
    };
    const input: GradingInput = {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'],
      content: sampleGradingInput.assessmentType === 'paper1' ? sampleGradingInput.responses[0].content : '',
    };
    const html = renderPrint(report, input);
    expect(html).not.toContain('class="report-print__source"');
    expect(html).not.toContain('旧报告未保存原文引证');
    expect(html).toContain('《作品甲》与《作品乙》');
  });
});
