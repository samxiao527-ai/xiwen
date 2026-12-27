import { describe, expect, it } from 'vitest';
import { describeMaterialUpload } from '@/lib/grading/material-feedback';
import {
  formatMaterialSize,
  isInlineMaterial,
  isMaterialPurpose,
  resolveMaterialMimeType,
  type MaterialUploadResult,
} from '@/lib/grading/materials';

const material = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '广告原文.png',
  mimeType: 'image/png',
  size: 2048,
};

function result(overrides: Partial<MaterialUploadResult> = {}): MaterialUploadResult {
  return {
    material,
    text: '一则广告的原文文字',
    guidingQuestion: null,
    guidingQuestionStatus: 'not_found',
    ...overrides,
  };
}

describe('材料上传结果反馈', () => {
  it('上传原文并识别到引导题时，明确告知两个字段都已填入并提示核对', () => {
    const feedback = describeMaterialUpload('source', result({
      guidingQuestion: '广告如何引导读者关注产品？',
      guidingQuestionStatus: 'extracted',
    }));
    expect(feedback.tone).toBe('success');
    expect(feedback.message).toContain('被分析原文');
    expect(feedback.message).toContain('识别到引导题');
    expect(feedback.message).toContain('核对');
  });

  it('原文文档中没有引导题时，不谎称已填入，提示手动填写', () => {
    const feedback = describeMaterialUpload('source', result());
    expect(feedback.tone).toBe('info');
    expect(feedback.message).toContain('未在文档中识别到引导题');
    expect(feedback.message).toContain('手动填写');
    expect(feedback.message).not.toContain('已填入引导题');
  });

  it('AI 识别不可用时保留原文提取结果，并提示手动填写引导题', () => {
    const feedback = describeMaterialUpload('source', result({ guidingQuestionStatus: 'unavailable' }));
    expect(feedback.tone).toBe('warning');
    expect(feedback.message).toContain('被分析原文');
    expect(feedback.message).toContain('暂不可用');
    expect(feedback.message).toContain('手动填写');
  });

  it('引导题与 Paper 2 所答题目文档分别使用对应字段名', () => {
    expect(describeMaterialUpload('guiding', result({ guidingQuestion: '作者如何表现时间？', guidingQuestionStatus: 'extracted' })))
      .toMatchObject({ tone: 'success', message: expect.stringContaining('引导题') });
    expect(describeMaterialUpload('question', result({ guidingQuestion: '比较两位作者如何表现孤独。', guidingQuestionStatus: 'extracted' })))
      .toMatchObject({ tone: 'success', message: expect.stringContaining('所答题目') });
    expect(describeMaterialUpload('question', result()).message).toContain('所答题目');
    expect(describeMaterialUpload('guiding', result({ guidingQuestionStatus: 'unavailable' })).tone).toBe('warning');
  });
});

describe('材料元数据工具', () => {
  it('只接受三种上传用途', () => {
    expect(isMaterialPurpose('source')).toBe(true);
    expect(isMaterialPurpose('guiding')).toBe(true);
    expect(isMaterialPurpose('question')).toBe(true);
    expect(isMaterialPurpose('essay')).toBe(false);
    expect(isMaterialPurpose(null)).toBe(false);
  });

  it('按扩展名解析真实 MIME，不信任错误的浏览器声明', () => {
    expect(resolveMaterialMimeType('原文.PDF', 'application/octet-stream')).toBe('application/pdf');
    expect(resolveMaterialMimeType('advertisement.png', 'text/html')).toBe('image/png');
    expect(resolveMaterialMimeType('guide.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(resolveMaterialMimeType('unknown.bin', 'application/x-custom')).toBe('application/x-custom');
  });

  it('仅图片与 PDF 内联展示，Word/TXT 走附件下载', () => {
    expect(isInlineMaterial('image/jpeg')).toBe(true);
    expect(isInlineMaterial('application/pdf')).toBe(true);
    expect(isInlineMaterial('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe(false);
    expect(isInlineMaterial('text/plain')).toBe(false);
  });

  it('文件大小格式化便于核对原件', () => {
    expect(formatMaterialSize(512)).toBe('512 B');
    expect(formatMaterialSize(2048)).toBe('2.0 KB');
    expect(formatMaterialSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
