import { describe, expect, it } from 'vitest';
import { getLockedRubric } from '@/lib/knowledge/rubrics';

const versions = ['language-literature-2021'] as const;

describe('锁定的 2021 官方评分标准', () => {
  it('Paper 1 每篇为 A/B/C/D 各 5 分，共 20 分', () => {
    const rubric = getLockedRubric('language_literature', versions[0], 'paper1', 'SL');
    expect(rubric.map((item) => [item.criterion, item.maxScore])).toEqual([
      ['A', 5], ['B', 5], ['C', 5], ['D', 5],
    ]);
    expect(rubric.reduce((sum, item) => sum + item.maxScore, 0)).toBe(20);
  });

  it('HL Paper 1 复用每篇 20 分细则，两篇合计 40 分', () => {
    const rubric = getLockedRubric('language_literature', versions[0], 'paper1', 'HL');
    expect(rubric).toHaveLength(4);
    expect(2 * rubric.reduce((sum, item) => sum + item.maxScore, 0)).toBe(40);
  });

  it('Paper 2 为 10/10/5/5，共 30 分', () => {
    const rubric = getLockedRubric('language_literature', versions[0], 'paper2', 'HL');
    expect(rubric.map((item) => [item.criterion, item.maxScore])).toEqual([
      ['A', 10], ['B', 10], ['C', 5], ['D', 5],
    ]);
    expect(rubric.reduce((sum, item) => sum + item.maxScore, 0)).toBe(30);
  });

  it.each(['paper1', 'paper2'] as const)('%s 每个分数段都有文本与官方 PDF 页码', (paper) => {
    const rubric = getLockedRubric('language_literature', versions[0], paper, 'SL');
    for (const criterion of rubric) {
      expect(criterion.descriptors.length).toBeGreaterThanOrEqual(6);
      for (const descriptor of criterion.descriptors) {
        expect(descriptor.text.length).toBeGreaterThan(10);
        expect(descriptor.pageStart).toBeGreaterThanOrEqual(47);
        expect(descriptor.pageEnd).toBeLessThanOrEqual(76);
        expect(descriptor.pageEnd).toBeGreaterThanOrEqual(descriptor.pageStart);
        expect(descriptor.minScore).toBeGreaterThanOrEqual(0);
        expect(descriptor.maxScore).toBeLessThanOrEqual(criterion.maxScore);
      }
    }
  });

  it('拒绝旧考纲和尚未提供指南的文学课程', () => {
    expect(() => getLockedRubric('language_literature', 'old', 'paper1', 'SL')).toThrow('未锁定');
    expect(() => getLockedRubric('literature', versions[0], 'paper1', 'SL')).toThrow('未锁定');
  });
});
