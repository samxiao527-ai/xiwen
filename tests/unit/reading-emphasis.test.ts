import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TermsPage from '@/app/terms/page';
import { AnalysisScopeCard } from '@/components/chat/analysis-scope-card';
import { MessageList, type ChatMessage } from '@/components/chat/message-list';
import { LongitudinalReportView } from '@/components/longitudinal-report-view';
import { MarketingHome } from '@/components/marketing/marketing-home';
import { ParagraphFeedback } from '@/components/paragraph-feedback';
import { ReportDetailSection } from '@/components/report-workspace/report-detail-section';
import { ReportPrintContent } from '@/components/report-workspace/report-print-content';
import { buildWorkspaceResponse } from '@/lib/grading/report-workspace';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';

function render(element: Parameters<typeof createElement>[0], props: object = {}) {
  return renderToStaticMarkup(createElement(element, props));
}

function renderDetail() {
  return render(ReportDetailSection, {
    report: sampleReport,
    model: buildWorkspaceResponse(sampleReport, sampleGradingInput, 0),
    revisionId: 'revision-id',
    sample: true,
  });
}

describe('连续阅读正文的局部加粗边界', () => {
  it('聊天答案不自动加粗首句或冒号前缀', () => {
    const message: ChatMessage = {
      id: 'answer-1',
      role: 'assistant',
      citations: [],
      content: '先明确中心论点。\n\n证据定位：回到第三段。\n\n先选一个意象。再解释它怎样影响读者。',
    };
    const html = render(MessageList, {
      messages: [message],
      onRetry: () => undefined,
      onSendText: () => undefined,
    });

    expect(html).not.toContain('<strong>');
    expect(html).toContain('证据定位：回到第三段。');
    expect(html).toContain('先选一个意象。再解释它怎样影响读者。');
  });

  it('营销反馈不使用句内粗体，分数和独立流程标签保留', () => {
    const html = render(MarketingHome);

    expect(html).not.toContain('<strong>语言特点找到了，分析还要再进一步。</strong>');
    expect(html).toContain('语言特点找到了，分析还要再进一步。选一处具体用词');
    expect(html).toContain('<strong>14<span>/20</span></strong>');
    expect(html).toContain('<strong>提交文本</strong>');
  });

  it('段落点评和分析范围中的文字与数字不做行内加粗', () => {
    const feedback = render(ParagraphFeedback, {
      feedback: {
        issues: ['中心论点还不够明确。'],
        strength: '已经找到具体意象。',
        nextStep: '补充意象与引导题的关系。',
      },
    });
    const scope = render(AnalysisScopeCard, {
      asOf: '2026-01-01T00:00:00.000Z',
      fromDate: '2025-12-01',
      toDate: '2026-01-01',
      essayCount: 3,
      readingList: [],
      singleEssay: false,
      onResolve: () => undefined,
    });

    expect(feedback).not.toContain('<strong>');
    expect(scope).not.toContain('<strong>');
    expect(scope).not.toContain('scope-count');
    expect(scope).toContain('本次将逐篇阅读 3 篇作文');
  });

  it('报告工作台取消句内标签粗体，保留分数与改法提示', () => {
    const detail = renderDetail();
    expect(detail).not.toContain('<strong>亮点：</strong>');
    expect(detail).toContain('<strong>4 / 5</strong>');
    expect(detail).not.toContain('<strong>对应学生稿：</strong>');
    expect(detail).not.toContain('<strong>具体改法：</strong>');
    expect(detail).not.toContain('<strong>下次注意：</strong>');
    expect(detail).not.toContain('<strong>标准 A</strong>');
    expect(detail).not.toMatch(/<strong>第 \d+ 段<\/strong>/);
    expect(detail).toContain('提升方向');
    expect(detail).toContain('具体改法：');
    expect(detail).toContain('下一步');
  });

  it('详细报告常驻展开全部修改建议，问题与改法不因分页被隐藏', () => {
    const detail = renderDetail();
    const [first] = sampleReport.suggestions;

    expect(detail).toContain(first.problem);
    expect(detail).toContain(first.action);
    for (const suggestion of sampleReport.suggestions) {
      expect(detail).toContain(suggestion.problem);
      expect(detail).toContain(suggestion.action);
    }
    expect(detail).toContain(sampleReport.overallEvaluation!);
    expect(detail).toContain(sampleReport.nextTime);
  });

  it('旧报告和打印正文同样避免句内粗体，打印总分保留', () => {
    const longitudinal = render(LongitudinalReportView, {
      report: sampleReport,
      reportId: 'report-id',
      title: '阅读测试',
      history: [],
      revisionId: 'revision-id',
      sample: true,
    });
    const print = render(ReportPrintContent, {
      report: sampleReport,
      input: sampleGradingInput,
      title: '阅读测试',
    });

    expect(longitudinal).not.toContain('<strong>下次注意：</strong>');
    expect(longitudinal).not.toContain('<strong>亮点：</strong>');
    expect(longitudinal).toContain('<strong>4 / 5</strong>');
    expect(print).not.toContain('<strong>下次注意：</strong>');
    expect(print).not.toContain('<strong>亮点：</strong>');
    expect(print).not.toContain('<strong>具体改法：</strong>');
    expect(print).toContain(`整篇报告总分：<strong>${sampleReport.totalScore} / ${sampleReport.maxScore}</strong>`);
  });

  it('法律正文不单独加粗句中短语', () => {
    expect(render(TermsPage)).not.toContain('<strong>');
  });

  it('样式层不再给聊天正文、行内范围数字和趋势维度设置粗体', () => {
    const globals = readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    const marketing = readFileSync(path.join(process.cwd(), 'src/app/marketing.css'), 'utf8');
    const trendRule = globals.match(/\.trend-dimension\s*\{[^}]*\}/)?.[0];
    const summaryRules = globals.match(/\.assistant-summary\s*\{[^}]*\}/g) ?? [];

    expect(globals).not.toContain('.assistant-body strong');
    expect(summaryRules.length).toBeGreaterThan(0);
    for (const rule of summaryRules) {
      expect(rule).not.toMatch(/font-weight:\s*(?:[5-9]\d\d|[1-9]\d{3})/);
    }
    expect(globals).not.toContain('.scope-count');
    expect(trendRule).toBeDefined();
    expect(trendRule).not.toContain('font-weight');
    expect(marketing).not.toContain('.lex-diagnostic-evidence > p strong');
    // MiSans 只带了一部分汉字；与系统字体混排会让部分字显得更粗。
    expect(marketing).not.toContain('MiSans');
  });
});
