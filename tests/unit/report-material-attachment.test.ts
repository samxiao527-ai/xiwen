import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MaterialLink, MaterialOriginal } from '@/components/material-attachment';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';

const imageFile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '广告原文.png',
  mimeType: 'image/png',
  size: 2048,
};
const guidingFile = {
  id: '22222222-2222-4222-8222-222222222222',
  name: '引导题.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  size: 4096,
};
const pdfFile = {
  id: '33333333-3333-4333-8333-333333333333',
  name: '广告原文.pdf',
  mimeType: 'application/pdf',
  size: 8192,
};

describe('报告中的原件回看', () => {
  it('图片原件内嵌预览并链接到鉴权原件地址', () => {
    const html = renderToStaticMarkup(createElement(MaterialOriginal, { material: imageFile, heading: '被分析原文原件' }));
    expect(html).toContain('material-original--image');
    expect(html).toContain(`src="/api/materials/${imageFile.id}"`);
    expect(html).toContain('被分析原文原件：广告原文.png');
    expect(html).toContain('视觉材料原件');
    expect(html).toContain('OCR');
  });

  it('PDF 与 Word 原件不强行内嵌，提供在新窗口打开 / 下载入口', () => {
    const pdfHtml = renderToStaticMarkup(createElement(MaterialOriginal, { material: pdfFile, heading: '被分析原文原件' }));
    expect(pdfHtml).toContain(`href="/api/materials/${pdfFile.id}"`);
    expect(pdfHtml).toContain('PDF · 8.0 KB');
    expect(pdfHtml).not.toContain('<img');

    const linkHtml = renderToStaticMarkup(createElement(MaterialLink, { material: guidingFile, label: '引导题原件' }));
    expect(linkHtml).toContain('引导题原件');
    expect(linkHtml).toContain('引导题.docx');
    expect(linkHtml).toContain(`href="/api/materials/${guidingFile.id}"`);
    expect(linkHtml).toContain('target="_blank"');
    expect(linkHtml).toContain('rel="noopener noreferrer"');
  });

  it('Paper 1 报告工作区展示被分析原文原件预览与引导题原件链接', () => {
    if (sampleGradingInput.assessmentType !== 'paper1') throw new Error('样例应为 Paper 1');
    const input: GradingInput = {
      ...sampleGradingInput,
      responses: [{ ...sampleGradingInput.responses[0], sourceFile: imageFile, guidingFile }],
    };
    const html = renderToStaticMarkup(createElement(ReportWorkspace, {
      report: sampleReport,
      reportId: 'report-id',
      title: '样例报告',
      history: [],
      revisionId: 'revision-id',
      sample: true,
      gradingInput: input,
    }));
    expect(html).toContain('被分析原文原件');
    expect(html).toContain(`src="/api/materials/${imageFile.id}"`);
    expect(html).toContain('引导题原件');
    expect(html).toContain('引导题.docx');
    expect(html).toContain(`href="/api/materials/${guidingFile.id}"`);
  });

  it('Paper 2 报告工作区在所答题目下提供原件链接', () => {
    const report: GradingReport = {
      ...structuredClone(sampleReport),
      assessmentType: 'paper2',
      suggestions: sampleReport.suggestions.map(({ responseIndex, paragraph, problem, action }) => ({
        responseIndex, paragraph, problem, action,
      })),
    };
    const input: GradingInput = {
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。',
      works: ['作品甲', '作品乙'],
      content: '比较论文正文内容足够长，用于通过校验。',
      questionFile: pdfFile,
    };
    const html = renderToStaticMarkup(createElement(ReportWorkspace, {
      report,
      reportId: 'report-id',
      title: '比较论文报告',
      history: [],
      revisionId: 'revision-id',
      sample: true,
      gradingInput: input,
    }));
    expect(html).toContain('所答题目原件');
    expect(html).toContain('广告原文.pdf');
    expect(html).toContain(`href="/api/materials/${pdfFile.id}"`);
    expect(html).not.toContain('被分析原文原件');
  });
});
