import { describe, expect, it } from 'vitest';
import { parseAiGrading, parseGradingInput } from '@/lib/grading/schema';

const paper1Response = {
  sourceText: '这是一则公益广告，通过醒目的视觉符号和简洁文字呼吁人们减少浪费。',
  guidingQuestion: '视觉元素如何建构意义？',
  content: '文章首先分析广告的色彩选择，并联系目标受众说明其传播效果。'.repeat(3),
};

const validAi = {
  responses: [{
    responseIndex: 0,
    criteria: ['A', 'B', 'C', 'D'].map((criterion) => ({
      criterion, score: 3, reason: '分析基本恰当，但证据与意义之间的联系仍不够深入。',
      strengths: ['能够识别主要文本特征'], citationIds: [`rubric-2021-paper1-${criterion}`],
      sourceEvidence: { paragraph: 1, excerpt: '醒目的视觉符号' },
      essayEvidence: { paragraph: 1, excerpt: '文章首先分析广告的色彩选择' },
    })),
  }],
  suggestions: [{
    responseIndex: 0, paragraph: 1, problem: '证据解释停留在表层', action: '补充色彩选择如何改变受众理解。',
    sourceEvidence: { paragraph: 1, excerpt: '醒目的视觉符号' },
    essayEvidence: { paragraph: 1, excerpt: '文章首先分析广告的色彩选择' },
  }],
  nextTime: '先写意义，再写手法名称。',
};

describe('批改输入', () => {
  it('接受完整 Paper 1 SL 输入', () => {
    const result = parseGradingInput({ course: 'language_literature', level: 'SL', assessmentType: 'paper1', responses: [paper1Response] });
    expect(result.assessmentType).toBe('paper1');
  });

  it('HL Paper 1 必须有两篇独立应答', () => {
    expect(() => parseGradingInput({ course: 'language_literature', level: 'HL', assessmentType: 'paper1', responses: [paper1Response] })).toThrow('两篇');
  });

  it('Paper 1 缺原文或引导题时拒绝评分', () => {
    expect(() => parseGradingInput({ course: 'language_literature', level: 'SL', assessmentType: 'paper1', responses: [{ ...paper1Response, sourceText: '' }] })).toThrow();
    expect(() => parseGradingInput({ course: 'language_literature', level: 'SL', assessmentType: 'paper1', responses: [{ ...paper1Response, guidingQuestion: '' }] })).toThrow();
  });

  it('Paper 2 必须有题目和两部不同作品', () => {
    const base = { course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20) };
    expect(parseGradingInput(base).assessmentType).toBe('paper2');
    expect(() => parseGradingInput({ ...base, question: '' })).toThrow();
    expect(() => parseGradingInput({ ...base, works: ['作品甲', '作品甲'] })).toThrow('不同');
  });
});

describe('图片原件的批改输入', () => {
  const imageFile = { id: '11111111-1111-4111-8111-111111111111', name: '原文.png', mimeType: 'image/png', size: 2048 };

  it('只上传原文图片、原文与引导题留空时可以提交 Paper 1，但作文正文必须有文字', () => {
    const result = parseGradingInput({
      course: 'language_literature', level: 'SL', assessmentType: 'paper1',
      responses: [{ sourceText: '', guidingQuestion: '', content: paper1Response.content, sourceFile: imageFile }],
    });
    expect(result.assessmentType).toBe('paper1');
  });

  it('作文正文图片不能替代正文文字：必须先 OCR 转成文字再提交', () => {
    expect(() => parseGradingInput({
      course: 'language_literature', level: 'SL', assessmentType: 'paper1',
      responses: [{ ...paper1Response, content: '', contentFile: { ...imageFile, name: '作文.png' } }],
    })).toThrow('作文正文太短');
  });

  it('引导题图片不能替代引导题文字；只有原文图片才允许引导题留空', () => {
    expect(() => parseGradingInput({
      course: 'language_literature', level: 'SL', assessmentType: 'paper1',
      responses: [{ ...paper1Response, guidingQuestion: '', guidingFile: { ...imageFile, name: '题目.png' } }],
    })).toThrow('请提供引导题');
  });

  it('Paper 2 的题目与正文都必须有文字，图片原件只用于回看', () => {
    expect(() => parseGradingInput({
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
      questionFile: { ...imageFile, name: '题目.png' },
    })).toThrow('请提供所答题目');
    expect(() => parseGradingInput({
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '',
      contentFile: { ...imageFile, name: '正文.png' },
    })).toThrow('作文正文太短');
  });
});

describe('模型候选报告校验', () => {
  it('接受结构完整的候选报告并保留 Paper 1 双引证', () => {
    const parsed = parseAiGrading(validAi, 'paper1', 'SL');
    expect(parsed.responses).toHaveLength(1);
    expect(parsed.responses[0].criteria[0].sourceEvidence).toEqual({ paragraph: 1, excerpt: '醒目的视觉符号' });
    expect(parsed.suggestions[0].essayEvidence).toEqual({ paragraph: 1, excerpt: '文章首先分析广告的色彩选择' });
  });

  it('Paper 1 的每条 Criterion 都必须有原文引证和作文引证', () => {
    const missingSource = structuredClone(validAi);
    Reflect.deleteProperty(missingSource.responses[0].criteria[0], 'sourceEvidence');
    expect(() => parseAiGrading(missingSource, 'paper1', 'SL')).toThrow('sourceEvidence');

    const missingEssay = structuredClone(validAi);
    Reflect.deleteProperty(missingEssay.responses[0].criteria[0], 'essayEvidence');
    expect(() => parseAiGrading(missingEssay, 'paper1', 'SL')).toThrow('essayEvidence');
  });

  it('Paper 1 的每条建议都必须有双引证', () => {
    const missingSource = structuredClone(validAi);
    Reflect.deleteProperty(missingSource.suggestions[0], 'sourceEvidence');
    expect(() => parseAiGrading(missingSource, 'paper1', 'SL')).toThrow('sourceEvidence');

    const missingEssay = structuredClone(validAi);
    Reflect.deleteProperty(missingEssay.suggestions[0], 'essayEvidence');
    expect(() => parseAiGrading(missingEssay, 'paper1', 'SL')).toThrow('essayEvidence');
  });

  it('Paper 1 建议段号必须与作文引证段号一致', () => {
    const invalid = structuredClone(validAi);
    invalid.suggestions[0].paragraph = 2;
    expect(() => parseAiGrading(invalid, 'paper1', 'SL')).toThrow('一致');
  });

  it('Paper 2 继续接受没有新增引证字段的旧候选结构', () => {
    const legacy = structuredClone(validAi);
    legacy.responses[0].criteria.forEach((criterion) => Reflect.deleteProperty(criterion, 'sourceEvidence'));
    legacy.suggestions = legacy.suggestions.map(({ responseIndex, paragraph, problem, action }) => ({ responseIndex, paragraph, problem, action }));
    expect(() => parseAiGrading(legacy, 'paper2', 'SL')).not.toThrow();
  });

  it('拒绝缺少 Criterion、越界分数和过多建议', () => {
    expect(() => parseAiGrading({ ...validAi, responses: [{ ...validAi.responses[0], criteria: validAi.responses[0].criteria.slice(0, 3) }] }, 'paper1', 'SL')).toThrow();
    expect(() => parseAiGrading({ ...validAi, responses: [{ ...validAi.responses[0], criteria: validAi.responses[0].criteria.map((item) => ({ ...item, score: 6 })) }] }, 'paper1', 'SL')).toThrow();
    expect(() => parseAiGrading({ ...validAi, suggestions: Array.from({ length: 4 }, (_, index) => ({ ...validAi.suggestions[0], paragraph: index + 1 })) }, 'paper1', 'SL')).toThrow();
  });

  it('每条 Criterion 必须至少有一个引用', () => {
    const invalid = structuredClone(validAi);
    invalid.responses[0].criteria[0].citationIds = [];
    expect(() => parseAiGrading(invalid, 'paper1', 'SL')).toThrow();
  });
});
