import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';
import { FeedbackPanel } from '@/components/report-workspace/feedback-panel';
import { buildWorkspaceResponse, type FeedbackTab } from '@/lib/grading/report-workspace';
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

function renderFeedback(
  report: GradingReport,
  input: GradingInput | null,
  activeTab: FeedbackTab,
) {
  const model = buildWorkspaceResponse(report, input, 0);
  return renderToStaticMarkup(createElement(FeedbackPanel, {
    report,
    model,
    activeTab,
    selectedAnchorId: null,
    revisionId: 'revision-id',
    sample: true,
    onTabChange: () => undefined,
    onAnchorActivate: () => undefined,
    onCitation: () => undefined,
  }));
}

function legacyReport(): GradingReport {
  const legacy = structuredClone(sampleReport);
  for (const response of legacy.responses) {
    for (const criterion of response.criteria) delete criterion.sourceEvidence;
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

describe('报告工作区双文本视图', () => {
  it('Paper 1 直接呈现原文、学生稿、反馈三联与三视图控制，不隐藏原文', () => {
    const html = renderWorkspace(sampleReport, sampleGradingInput);
    expect(html).toContain('data-assessment="paper1"');
    expect(html).toContain('data-mobile-panel="source"');
    expect(html).toContain('data-mobile-panel="essay"');
    expect(html).toContain('data-mobile-panel="feedback"');
    expect(html).toContain('id="source-panel-heading"');
    expect(html).toContain('>被分析原文</h2>');
    expect(html).toContain('>学生稿</h2>');
    expect(html).toContain('>批改反馈</h2>');
    expect(html).toContain(sampleGradingInput.responses[0].sourceText);
    expect(html).not.toContain('<details data-source-text');
    expect(html).toContain('>原文</button>');
    expect(html).toContain('>学生稿</button>');
    expect(html).toContain('>反馈</button>');
    expect(html).toContain('data-source-marker="evidence:0:A:0"');
    expect(html).toContain('data-origin-marker="evidence:0:A:0"');
  });

  it('Paper 2 保留学生稿与反馈双视图，不虚构被分析原文', () => {
    const html = renderWorkspace(paper2Report, paper2Input);
    expect(html).toContain('data-assessment="paper2"');
    expect(html).not.toContain('data-mobile-panel="source"');
    expect(html).not.toContain('>原文</button>');
    expect(html).toContain('>学生稿</button>');
    expect(html).toContain('>反馈</button>');
    expect(html).toContain('《作品甲》与《作品乙》');
  });

  it('Paper 2 反馈定位按钮统一为定位学生稿，不再出现“定位原文”', () => {
    const annotations = renderFeedback(paper2Report, paper2Input, 'annotations');
    expect(annotations).toContain('aria-label="定位学生稿：批注 1，第 2 段"');
    expect(annotations).not.toContain('定位原文');

    const suggestions = renderFeedback(paper2Report, paper2Input, 'suggestions');
    expect(suggestions).toContain('aria-label="定位学生稿：建议 1，第 3 段"');
    expect(suggestions).not.toContain('定位原文');
  });

  it('同段行内批注胶囊超过阈值时聚合到段尾，原位锚点与完整命名保留', () => {
    const html = renderWorkspace(sampleReport, sampleGradingInput);
    // 样例被分析原文第 1 段集中 4 条行内批注（超过阈值 2）→ 生成一个段尾聚合区。
    expect(html).toContain('aria-label="本段 4 条批注聚合到段尾"');
    expect((html.match(/class="report-workspace__marker-summary"/g) ?? []).length).toBe(1);
    // 聚合区内每条批注保留完整 aria-label 与锚点属性，并展示评分/证据/评语。
    expect(html).toContain('aria-label="被分析原文：批注 1 评分证据"');
    expect(html).toContain('aria-label="被分析原文：批注 4 评分证据"');
    expect(html).toContain('data-source-marker="evidence:0:C:2"');
    expect(html).toContain('“褪色的门牌、改道的河流与记忆中的街道彼此错位”');
    // 学生稿第 3 段仅 2 条行内批注，未超过阈值 → 胶囊仍按原位渲染。
    expect(html).toContain('data-origin-marker="evidence:0:B:1"');
    expect(html).toContain('data-origin-marker="evidence:0:D:3"');
  });

  it('每条 Paper 1 标准与建议都有分别关联同一反馈的双定位动作', () => {
    const annotations = renderFeedback(sampleReport, sampleGradingInput, 'annotations');
    expect(annotations).toContain('被分析原文引证');
    expect(annotations).toContain('学生稿引证');
    expect(annotations).toContain('aria-label="定位原文：批注 1，第 1 段"');
    expect(annotations).toContain('aria-label="定位学生稿：批注 1，第 2 段"');

    const suggestions = renderFeedback(sampleReport, sampleGradingInput, 'suggestions');
    expect(suggestions).toContain('aria-label="定位原文：建议 1，第 1 段"');
    expect(suggestions).toContain('aria-label="定位学生稿：建议 1，第 3 段"');
    expect(suggestions).toContain('改道的河流');
    expect(suggestions).toContain('作者用了大量水的意象，还有今昔对比。');
  });

  it('旧报告缺原文引证时保留其余反馈和学生稿定位，不生成伪造原文按钮', () => {
    const legacy = legacyReport();
    const annotations = renderFeedback(legacy, sampleGradingInput, 'annotations');
    expect(annotations).toContain('旧报告未保存原文引证');
    expect(annotations).toContain(sampleReport.responses[0].criteria[0].reason);
    expect(annotations).toContain('aria-label="定位学生稿：批注 1，第 2 段"');
    expect(annotations).not.toContain('aria-label="定位原文：批注 1');

    const suggestions = renderFeedback(legacy, sampleGradingInput, 'suggestions');
    expect(suggestions).toContain('旧报告未保存原文引证');
    expect(suggestions).toContain('aria-label="定位学生稿：建议 1，第 3 段"');
    expect(suggestions).not.toContain('aria-label="定位原文：建议 1');
  });

  it('gradingInput 缺失时反馈完整保留且没有任何伪定位按钮', () => {
    const annotations = renderFeedback(sampleReport, null, 'annotations');
    expect(annotations).toContain('被分析原文暂不可用');
    expect(annotations).toContain('学生稿暂不可用');
    expect(annotations).toContain(sampleReport.responses[0].criteria[0].reason);
    expect(annotations).not.toContain('report-workspace__locate');

    const suggestions = renderFeedback(sampleReport, null, 'suggestions');
    expect(suggestions).toContain(sampleReport.suggestions[0].action);
    expect(suggestions).not.toContain('report-workspace__locate');
  });
});
