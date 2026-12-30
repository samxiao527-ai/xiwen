import { describe, expect, it } from 'vitest';
import { gradingInputSchema } from '@/lib/grading/schema';

const file = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '被分析原文.pdf',
  mimeType: 'application/pdf',
  size: 1024,
};

const basePaper1 = {
  course: 'language_literature' as const,
  level: 'SL' as const,
  assessmentType: 'paper1' as const,
  responses: [{
    sourceText: '多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。',
    guidingQuestion: '作者如何通过意象表现归乡经验？',
    content: '作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。',
  }],
};

const basePaper2 = {
  course: 'language_literature' as const,
  level: 'SL' as const,
  assessmentType: 'paper2' as const,
  question: '比较两位作者如何表现孤独。',
  works: ['作品甲', '作品乙'] as [string, string],
  content: '两位作者都借环境描写表现孤独，但一部侧重城市空间，一部侧重自然意象。',
};

describe('作文输入的原件引用', () => {
  it('旧草稿 / 旧报告没有原件字段时照常通过校验', () => {
    expect(gradingInputSchema.safeParse(basePaper1).success).toBe(true);
    expect(gradingInputSchema.safeParse(basePaper2).success).toBe(true);
  });

  it('Paper 1 保留被分析原文原件与引导题原件引用', () => {
    const guiding = { ...file, id: '22222222-2222-4222-8222-222222222222', name: '引导题.png', mimeType: 'image/png' };
    const parsed = gradingInputSchema.parse({
      ...basePaper1,
      responses: [{ ...basePaper1.responses[0], sourceFile: file, guidingFile: guiding }],
    });
    expect(parsed.assessmentType).toBe('paper1');
    if (parsed.assessmentType !== 'paper1') throw new Error('unreachable');
    expect(parsed.responses[0].sourceFile).toEqual(file);
    expect(parsed.responses[0].guidingFile).toEqual(guiding);
  });

  it('Paper 2 保留所答题目原件引用', () => {
    const parsed = gradingInputSchema.parse({ ...basePaper2, questionFile: { ...file, name: '所答题目.docx' } });
    expect(parsed.assessmentType).toBe('paper2');
    if (parsed.assessmentType !== 'paper2') throw new Error('unreachable');
    expect(parsed.questionFile?.name).toBe('所答题目.docx');
  });

  it('Paper 1 支持逐张追加的原文原件列表 sourceFiles，同时继续保留首张 sourceFile', () => {
    const second = { ...file, id: '33333333-3333-4333-8333-333333333333', name: '被分析原文-第2页.png', mimeType: 'image/png' };
    const parsed = gradingInputSchema.parse({
      ...basePaper1,
      responses: [{ ...basePaper1.responses[0], sourceFile: file, sourceFiles: [file, second], contentFile: file, contentFiles: [file, second] }],
    });
    if (parsed.assessmentType !== 'paper1') throw new Error('unreachable');
    expect(parsed.responses[0].sourceFile).toEqual(file);
    expect(parsed.responses[0].sourceFiles).toEqual([file, second]);
    expect(parsed.responses[0].contentFile).toEqual(file);
    expect(parsed.responses[0].contentFiles).toEqual([file, second]);
    const invalid = gradingInputSchema.safeParse({
      ...basePaper1,
      responses: [{ ...basePaper1.responses[0], sourceFiles: [{ ...file, id: '../evil' }] }],
    });
    expect(invalid.success).toBe(false);

    const paper2Parsed = gradingInputSchema.parse({ ...basePaper2, contentFile: file, contentFiles: [file, second] });
    if (paper2Parsed.assessmentType !== 'paper2') throw new Error('unreachable');
    expect(paper2Parsed.contentFile).toEqual(file);
    expect(paper2Parsed.contentFiles).toEqual([file, second]);
  });

  it('伪造或损坏的原件引用会被拒绝，不进入草稿与报告', () => {
    const bad = gradingInputSchema.safeParse({
      ...basePaper1,
      responses: [{ ...basePaper1.responses[0], sourceFile: { ...file, id: '../../etc/passwd' } }],
    });
    expect(bad.success).toBe(false);
    const tooLarge = gradingInputSchema.safeParse({
      ...basePaper1,
      responses: [{ ...basePaper1.responses[0], sourceFile: { ...file, size: 20 * 1024 * 1024 } }],
    });
    expect(tooLarge.success).toBe(false);
  });
});
