import { describe, expect, it } from 'vitest';
import { selectVerifiedEntries, validateEssayEvidence } from '@/lib/analysis/evidence';

const CONTENT = [
  '作者甲通过寒冷与夜晚的意象表现孤独，节奏缓慢。',
  '作者乙借助叙事视角拉远距离，直到结尾才揭示人物关系。',
  '比较二人对孤独的收束方式，可以看到不同的伦理立场。',
].join('\n\n');

describe('原文证据逐字与段落校验', () => {
  it('逐字存在于指定段落的证据通过校验', () => {
    const { evidence, dropped } = validateEssayEvidence(CONTENT, [
      { paragraph: 2, excerpt: '叙事视角拉远距离' },
      { paragraph: 3, excerpt: '不同的伦理立场' },
    ]);
    expect(evidence).toHaveLength(2);
    expect(dropped).toEqual([]);
  });

  it('摘录真实存在但段落定位错误时剔除', () => {
    const { evidence, dropped } = validateEssayEvidence(CONTENT, [
      { paragraph: 2, excerpt: '寒冷与夜晚的意象' }, // 实际在第 1 段
    ]);
    expect(evidence).toEqual([]);
    expect(dropped).toEqual([{ paragraph: 2, excerpt: '寒冷与夜晚的意象' }]);
  });

  it('改写过的引用不是逐字证据，整条观察剔除', () => {
    const entries = selectVerifiedEntries({
      entries: [
        {
          dimension: 'argumentation',
          observation: '学生改写引用了原文。',
          evidence: [{ paragraph: 1, excerpt: '作者甲用意象写出孤独感' }],
        },
      ],
    }, CONTENT);
    expect(entries).toEqual([]);
  });

  it('混合证据保留有效部分并记录无效部分', () => {
    const entries = selectVerifiedEntries({
      entries: [
        {
          dimension: 'language',
          observation: '部分证据有效。',
          evidence: [
            { paragraph: 1, excerpt: '节奏缓慢' },
            { paragraph: 9, excerpt: '不存在的段落' },
          ],
        },
      ],
    }, CONTENT);
    expect(entries).toHaveLength(1);
    expect(entries[0].evidence).toEqual([{ paragraph: 1, excerpt: '节奏缓慢' }]);
  });

  it('模型输出的结构不合法时安全失败而不是放行', () => {
    expect(() => selectVerifiedEntries({ entries: [{ dimension: 'mind_reading', observation: 'x', evidence: [{ paragraph: 1, excerpt: '节奏缓慢' }] }] }, CONTENT)).toThrow();
    expect(() => selectVerifiedEntries({ entries: [{ dimension: 'analysis' }] }, CONTENT)).toThrow();
    expect(() => selectVerifiedEntries('not-an-object', CONTENT)).toThrow();
  });

  it('Paper 1 中被分析原文的措辞不能作为学生正文证据通过', () => {
    const sourceTextOnly = '这段只出现在被分析原文里，绝不可能算学生写作。';
    const entries = selectVerifiedEntries({
      entries: [
        {
          dimension: 'textual_evidence',
          observation: '试图把原文当学生正文。',
          evidence: [{ paragraph: 1, excerpt: sourceTextOnly.slice(0, 12) }],
        },
      ],
    }, CONTENT);
    expect(entries).toEqual([]);
  });
});
