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

describe('作文信息输入页的材料上传入口', () => {
  it('Paper 1 为被分析原文与引导题分别提供上传入口，保留原有作文上传与字段 id', () => {
    const html = render();
    for (const id of ['source-0', 'source-upload-0', 'question-0', 'guiding-upload-0', 'upload-0', 'content-0']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html.indexOf('id="upload-0"')).toBeLessThan(html.indexOf('id="content-0"'));
    expect(html).toContain('上传作文并自动填入，或直接粘贴到下方');
    expect(html).toContain('上传被分析原文文档');
    expect(html).toContain('上传引导题文档');
    expect(html).toContain('若已出现在上方原文文档中，上传原文后会自动识别并填入');
    expect(html).toContain('文档中含引导题时，AI 会识别并填入下方引导题');
    expect(html).toContain('图片自动 OCR');
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".txt,.md,.docx,.pdf,.jpg,.jpeg,.png,.gif,.webp"');
  });

  it('Paper 1 HL 显示两篇应答，各自拥有独立的材料上传入口', () => {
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
    expect(html).toContain('原件已保存');
    expect(html).toContain('被分析原文·广告.png');
    expect(html).toContain('引导题.docx');
    expect(html).toContain(`href="/api/materials/${sourceFile.id}"`);
    expect(html).toContain(`href="/api/materials/${guidingFile.id}"`);
  });

  it('Paper 2 的所答题目（引导题）同样支持上传并由 AI 提取，保留原字段与作品输入', () => {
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
    expect(html).toContain('上传所答题目文档');
    expect(html).toContain('AI 从文档中提取所答题目');
    expect(html).toContain('原件已保存');
    expect(html).toContain('所答题目.pdf');
    expect(html).toContain(`href="/api/materials/${guidingFile.id}"`);
    expect(html).not.toContain('id="source-upload-0"');
  });

  it('工作台式表单包含步骤指引、单选卡片与锁定状态', () => {
    const html = render();
    expect(html).toContain('填写指引');
    expect(html).toContain('选择卷别与级别');
    expect(html).toContain('choice-option');
    expect(html).toMatch(/name="assessment"[^>]*value="paper1"/);
    expect(html).toMatch(/name="level"[^>]*value="SL"/);
    expect(html).toContain('生成详细报告');
  });
});
