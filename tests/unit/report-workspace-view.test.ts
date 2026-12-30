import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';
import { AnnotationPanel } from '@/components/report-workspace/annotation-panel';
import { buildWorkspaceResponse } from '@/lib/grading/report-workspace';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';

function renderWorkspace(report: GradingReport, gradingInput: GradingInput | null) {
  return renderToStaticMarkup(createElement(ReportWorkspace, {
    report,
    reportId: 'report-id',
    title: '双文本测试报告',
    history: [],
    revisionId: 'revision-id',
    sample: true,
    gradingInput,
  }));
}

function legacyReport(): GradingReport {
  const legacy = structuredClone(sampleReport);
  delete legacy.overallEvaluation;
  for (const response of legacy.responses) {
    delete response.annotations;
    for (const criterion of response.criteria) {
      delete criterion.improvement;
      delete criterion.sourceEvidence;
    }
  }
  for (const suggestion of legacy.suggestions) {
    delete suggestion.sourceEvidence;
    delete suggestion.essayEvidence;
  }
  return legacy;
}

const paper2Input: GradingInput = {
  course: 'language_literature',
  level: 'SL',
  assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。',
  works: ['作品甲', '作品乙'],
  content: sampleGradingInput.assessmentType === 'paper1' ? sampleGradingInput.responses[0].content : '',
};

const paper2Report: GradingReport = {
  ...structuredClone(sampleReport),
  assessmentType: 'paper2',
  suggestions: sampleReport.suggestions.map(({ responseIndex, paragraph, problem, action }) => ({
    responseIndex, paragraph, problem, action,
  })),
};

describe('详细报告：批注式精读 + 完整详报', () => {
  it('Paper 1 顶部被分析原文默认收起，页面只出现一份带行内批注的学生文章', () => {
    const html = renderWorkspace(sampleReport, sampleGradingInput);
    expect(html).toContain('data-assessment="paper1"');
    expect(html).toContain('<details class="report-workspace__source-panel"');
    expect(html).not.toContain('<details class="report-workspace__source-panel" open');
    expect(html).toContain('>被分析原文</span>');
    expect(html).toContain(sampleGradingInput.assessmentType === 'paper1' ? sampleGradingInput.responses[0].sourceText : '');

    // 只保留一份学生文章，不再有旧版右栏反馈面板、页签或分页。
    expect((html.match(/class="report-workspace__essay-card"/g) ?? []).length).toBe(1);
    expect(html).toContain('>学生稿</h2>');
    expect(html).toContain('report-workspace__annotation-legend');
    expect(html).toContain('>亮点 4</span>');
    expect(html).toContain('>待提升 4</span>');
    expect(html).toContain('report-workspace__annotation-highlight--strength');
    expect(html).toContain('report-workspace__annotation-highlight--issue');
    expect(html).toContain('data-annotation-marker="annotation:0:0"');
    expect(html).toContain('data-annotation-marker="annotation:0:3"');
    expect(html).toContain('data-annotation-marker="annotation:0:7"');
    expect(html).not.toContain('report-workspace__tabs');
    expect(html).not.toContain('report-workspace__feedback-panel');
    expect(html).not.toContain('report-workspace__pagination');
    expect(html).not.toContain('report-workspace__locate');
    expect(html).not.toContain('定位原文');
    expect(html).not.toContain('定位学生稿');
    expect(html).not.toContain('出处');
    expect(html).not.toContain('citation-links');
    expect(html).not.toContain('关闭出处');
    // 未点击批注前不渲染右侧详情面板。
    expect(html).not.toContain('class="report-workspace__annotation-panel');
  });

  it('学生文章下方常驻完整详报：总评、四项标准评价与提升方向、全部修改建议与下一步', () => {
    const html = renderWorkspace(sampleReport, sampleGradingInput);
    expect(html).toContain('id="report-detail-heading"');
    expect(html).toContain('>详细报告</h2>');
    expect(html).toContain('>总评</h3>');
    expect(html).toContain(sampleReport.overallEvaluation!);
    expect(html).toContain('>四项评分标准</h3>');
    expect(html).toContain('>修改建议</h3>');
    expect(html).toContain('>下一步</h3>');
    expect(html).toContain(sampleReport.nextTime);
    for (const criterion of sampleReport.responses[0].criteria) {
      expect(html).toContain(criterion.reason);
      expect(html).toContain(criterion.improvement!);
    }
    for (const suggestion of sampleReport.suggestions) {
      expect(html).toContain(suggestion.problem);
      expect(html).toContain(`具体改法：${suggestion.action}`);
    }
    expect(html).toContain('data-criterion="A"');
    expect(html).toContain('data-criterion="D"');
  });

  it('Paper 2 不出现被分析原文折叠栏，同样展示批注文章与完整详报', () => {
    const html = renderWorkspace(paper2Report, paper2Input);
    expect(html).toContain('data-assessment="paper2"');
    expect(html).not.toContain('report-workspace__source-panel');
    expect(html).toContain('《作品甲》与《作品乙》');
    expect((html.match(/class="report-workspace__essay-card"/g) ?? []).length).toBe(1);
    expect(html).toContain('data-annotation-marker="annotation:0:0"');
    expect(html).toContain(sampleReport.overallEvaluation!);
  });

  it('旧报告没有逐句批注、提升方向与总评字段时，用现有数据派生批注并展示兜底总评', () => {
    const legacy = legacyReport();
    const html = renderWorkspace(legacy, sampleGradingInput);
    expect(html).toContain('>亮点 2</span>');
    expect(html).toContain('>待提升 2</span>');
    expect(html).toContain('data-annotation-marker="annotation:0:derived:A:0"');
    expect(html).toContain('data-annotation-marker="annotation:0:derived:B:1"');
    expect(html).toContain('data-annotation-marker="annotation:0:derived:C:2"');
    expect(html).toContain('data-annotation-marker="annotation:0:derived:D:3"');
    expect(html).toContain(legacy.responses[0].criteria[0].reason);
    expect(html).toContain('当前总分 14 / 20。');
    expect(html).toContain('已经做好的地方');
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('旧报告未保存');

    const model = buildWorkspaceResponse(legacy, sampleGradingInput, 0);
    expect(model.annotations.map((annotation) => annotation.kind)).toEqual(['strength', 'issue', 'issue', 'strength']);
    expect(model.annotations[1].action).toContain('挑一个意象写透');
    expect(model.annotations.every((annotation) => annotation.fromModel === false)).toBe(true);
  });

  it('gradingInput 缺失时文章显示真实空状态，下方详报仍完整保留', () => {
    const html = renderWorkspace(sampleReport, null);
    expect(html).toContain('被分析原文暂不可用');
    expect(html).toContain('学生稿暂不可用');
    expect(html).toContain(sampleReport.overallEvaluation!);
    expect(html).toContain(sampleReport.responses[0].criteria[0].reason);
    expect(html).toContain(sampleReport.suggestions[0].action);
    expect(html).not.toContain('data-annotation-marker');
  });
});

describe('批注详情面板', () => {
  it('问题批注展示关联标准、原句、问题在哪与怎么改，并提供上一条/下一条', () => {
    const model = buildWorkspaceResponse(sampleReport, sampleGradingInput, 0);
    const issue = model.annotations.find((annotation) => annotation.kind === 'issue')!;
    const html = renderToStaticMarkup(createElement(AnnotationPanel, {
      annotation: issue,
      model,
      onClose: () => undefined,
      onSelectPrevious: () => undefined,
      onSelectNext: () => undefined,
      hasPrevious: true,
      hasNext: true,
    }));
    expect(html).toContain('待提升');
    expect(html).toContain(`批注 ${issue.displayIndex + 1} / ${model.annotations.length}`);
    expect(html).toContain(issue.title);
    expect(html).toContain('评分标准 B · 分析与评价 · 3 / 5');
    expect(html).toContain('问题在哪');
    expect(html).toContain(issue.comment);
    expect(html).toContain('怎么改');
    expect(html).toContain(issue.action);
    expect(html).toContain('aria-label="关闭批注"');
    expect(html).toContain('上一条');
    expect(html).toContain('下一条');
    expect(html).not.toContain('disabled=""');
  });

  it('亮点批注展示好在哪与如何保持；首条禁用上一条', () => {
    const model = buildWorkspaceResponse(sampleReport, sampleGradingInput, 0);
    const strength = model.annotations[0];
    expect(strength.kind).toBe('strength');
    const html = renderToStaticMarkup(createElement(AnnotationPanel, {
      annotation: strength,
      model,
      onClose: () => undefined,
      onSelectPrevious: () => undefined,
      onSelectNext: () => undefined,
      hasPrevious: false,
      hasNext: true,
    }));
    expect(html).toContain('亮点');
    expect(html).toContain('好在哪');
    expect(html).toContain('如何保持');
    expect(html).toContain(strength.comment);
    expect(html).toContain(strength.action);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?上一条/);
  });
});
