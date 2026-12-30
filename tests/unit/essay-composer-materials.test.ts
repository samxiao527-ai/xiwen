import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EssayComposer } from '@/components/essay-composer';
import type { GradingInput } from '@/lib/grading/schema';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const sourceFile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '被分析原文·广告.png',
  mimeType: 'image/png',
  size: 2048,
};
const guidingFile = {
  id: '22222222-2222-4222-8222-222222222222',
  name: '引导题.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  size: 4096,
};

function render(initialInput?: GradingInput) {
  return renderToStaticMarkup(createElement(EssayComposer, {
    currentUserId: 'user-1',
    canGenerateReport: true,
    initialInput,
  }));
}

describe('详细报告创建页：上传坐在输入框里', () => {
  it('Paper 1 的原文、引导题上传与正文上传都在各自输入框内部，字段 id 不变', () => {
    const html = render();
    for (const id of ['source-0', 'source-upload-0', 'question-0', 'guiding-upload-0', 'upload-0', 'content-0']) {
      expect(html).toContain(`id="${id}"`);
    }
    const order = ['source-0', 'source-upload-0', 'question-0', 'guiding-upload-0', 'content-0', 'upload-0']
      .map((id) => html.indexOf(`id="${id}"`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html.match(/class="(?:upload-field|material-upload) essay-input"/g)?.length).toBe(3);
    expect(html).toContain('class="upload-field essay-input"');
    expect(html).toContain('aria-label="上传被分析原文文档"');
    expect(html).toContain('aria-label="上传引导题文档"');
    expect(html).toContain('aria-label="上传作文文件"');
    expect(html).toContain('<span>上传原文</span>');
    expect(html).toContain('<span>上传题目</span>');
    expect(html).toContain('<span>上传作文</span>');
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".txt,.md,.docx,.pdf,.jpg,.jpeg,.png,.gif,.webp"');
  });

  it('页面不再出现描述性小字、步骤指引或提示卡片', () => {
    const html = render();
    for (const removed of [
      '上传作文并自动填入，或直接粘贴到下方',
      '填写指引',
      '选择卷别与级别',
      '2021 版评分细则',
      '必填 · 上传后请核对识别结果',
      '评分通常在 60 秒内完成',
      '上传的原件会随草稿与报告保存',
      'AI 会自动 OCR',
    ]) {
      expect(html).not.toContain(removed);
    }
  });

  it('所有上传入口都允许一次选择多个文件', () => {
    const paper1Html = render();
    expect(paper1Html.match(/type="file"[^>]*\bmultiple(?:="")?/g)).toHaveLength(3);
    const paper2Html = render({
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。',
      works: ['作品甲', '作品乙'],
      content: '这篇比较论文正文内容足够长，用于通过校验。',
    });
    expect(paper2Html.match(/type="file"[^>]*\bmultiple(?:="")?/g)).toHaveLength(2);
  });

  it('Paper 1 HL 显示两篇应答，各自拥有独立的输入框内上传入口', () => {
    const input: GradingInput = {
      course: 'language_literature',
      level: 'HL',
      assessmentType: 'paper1',
      responses: [
        {
          sourceText: '第一篇被分析原文的内容足够长。',
          guidingQuestion: '作者如何表现时间？',
          content: '第一篇作文正文内容足够长，用于通过校验。',
          sourceFile,
          guidingFile,
        },
        {
          sourceText: '第二篇被分析原文的内容足够长。',
          guidingQuestion: '第二篇的引导题是什么？',
          content: '第二篇作文正文内容足够长，用于通过校验。',
        },
      ],
    };
    const html = render(input);
    for (const id of ['source-upload-0', 'guiding-upload-0', 'source-upload-1', 'guiding-upload-1', 'upload-1', 'content-1']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('应答 1');
    expect(html).toContain('应答 2');
    expect(html).toContain('被分析原文·广告.png');
    expect(html).toContain('引导题.docx');
    expect(html).toContain(`href="/api/materials/${sourceFile.id}"`);
    expect(html).toContain(`href="/api/materials/${guidingFile.id}"`);
    expect(html).toContain('aria-label="移除附件 被分析原文·广告.png"');
    expect(html).toContain('aria-label="移除附件 引导题.docx"');
    expect(html).not.toContain('原件已保存');
  });

  it('逐张追加的多页被分析原文全部展示，仍保留上传原文入口与整体移除', () => {
    const secondPage = {
      ...sourceFile,
      id: '33333333-3333-4333-8333-333333333333',
      name: '被分析原文·第2页.png',
      size: 3072,
    };
    const html = render({
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper1',
      responses: [{
        sourceText: '第一页 OCR 文字\n第二页 OCR 文字',
        guidingQuestion: '作者如何通过意象表现归乡？',
        content: '这篇作文正文内容足够长，用于通过校验和展示。',
        sourceFile,
        sourceFiles: [sourceFile, secondPage],
      }],
    });
    expect(html).toContain('被分析原文·广告.png');
    expect(html).toContain('被分析原文·第2页.png');
    expect(html).toContain(`href="/api/materials/${sourceFile.id}"`);
    expect(html).toContain(`href="/api/materials/${secondPage.id}"`);
    expect(html).toContain('aria-label="移除全部 2 个附件"');
    expect(html).toContain('<span>上传原文</span>');
  });

  it('逐张追加的多张作文照片全部展示，并显示累计识别字数，仍可继续上传作文', () => {
    const secondPage = {
      ...sourceFile,
      id: '55555555-5555-4555-8555-555555555555',
      name: '作文第2页.png',
      size: 4096,
    };
    const content = '第一页识别出的作文文字。\n第二页识别出的作文文字。';
    const input: GradingInput = {
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper1',
      responses: [{
        sourceText: '被分析原文内容足够长，用于通过校验。',
        guidingQuestion: '作者如何通过意象表现归乡？',
        content,
        contentFile: sourceFile,
        contentFiles: [sourceFile, secondPage],
      }],
    };
    const html = render(input);
    expect(html).toContain('被分析原文·广告.png');
    expect(html).toContain('作文第2页.png');
    expect(html).not.toContain(`href="/api/materials/${sourceFile.id}"`);
    expect(html).toContain(`已读取 ${content.length} 个字符`);
    expect(html).toContain('<span>上传作文</span>');
    expect(html).toContain('aria-label="移除上传结果"');
    expect(html).not.toContain('上传解析结果将替换当前作文正文');

    const paper2Html = render({
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。',
      works: ['作品甲', '作品乙'],
      content: '比较论文第一页。\n比较论文第二页。',
      contentFile: sourceFile,
      contentFiles: [sourceFile, secondPage],
    });
    expect(paper2Html).toContain('被分析原文·广告.png');
    expect(paper2Html).toContain('作文第2页.png');
  });

  it('Paper 2 的所答题目同样在输入框内上传，保留原字段与作品输入', () => {
    const input: GradingInput = {
      course: 'language_literature',
      level: 'SL',
      assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。',
      works: ['作品甲', '作品乙'],
      content: '这篇比较论文正文内容足够长，用于通过校验。',
      questionFile: { ...guidingFile, name: '所答题目.pdf', mimeType: 'application/pdf' },
    };
    const html = render(input);
    for (const id of ['paper2-question', 'paper2-question-upload', 'work-1', 'work-2', 'paper2-upload', 'paper2-content']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('aria-label="上传所答题目文档"');
    expect(html.indexOf('id="paper2-question"')).toBeLessThan(html.indexOf('id="paper2-question-upload"'));
    expect(html.indexOf('id="paper2-content"')).toBeLessThan(html.indexOf('id="paper2-upload"'));
    expect(html).toContain('所答题目.pdf');
    expect(html).toContain(`href="/api/materials/${guidingFile.id}"`);
    expect(html).not.toContain('id="source-upload-0"');
  });

  it('卷别与级别用真实单选控件，主操作保留提交按钮', () => {
    const html = render();
    expect(html).toMatch(/name="assessment"[^>]*value="paper1"/);
    expect(html).toMatch(/name="assessment"[^>]*value="paper2"/);
    expect(html).toMatch(/name="level"[^>]*value="SL"/);
    expect(html).toMatch(/name="level"[^>]*value="HL"/);
    expect(html).toContain('生成详细报告');
    expect(html).not.toContain('choice-option');
    expect(html).not.toContain('essay-composer__guide');
  });
});
