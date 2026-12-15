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
      essayEvidence: { paragraph: 1, excerpt: '文章首先分析广告的色彩选择' },
    })),
  }],
  suggestions: [{ responseIndex: 0, paragraph: 1, problem: '证据解释停留在表层', action: '补充色彩选择如何改变受众理解。' }],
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

describe('模型候选报告校验', () => {
  it('接受结构完整的候选报告', () => {
    expect(parseAiGrading(validAi, 'paper1', 'SL').responses).toHaveLength(1);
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
