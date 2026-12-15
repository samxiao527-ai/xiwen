import { describe, expect, it } from 'vitest';
import {
  ACTIVE_COURSE,
  expectedPaper1Responses,
  isCourseActive,
  reportMaxScore,
} from '@/lib/domain';

describe('课程与考核领域规则', () => {
  it('只激活已提供官方指南的语言与文学课程', () => {
    expect(ACTIVE_COURSE).toBe('language_literature');
    expect(isCourseActive('language_literature')).toBe(true);
    expect(isCourseActive('literature')).toBe(false);
  });

  it('SL 写一篇 Paper 1，HL 写两篇', () => {
    expect(expectedPaper1Responses('SL')).toBe(1);
    expect(expectedPaper1Responses('HL')).toBe(2);
  });

  it('Paper 1 每篇 20 分，Paper 2 共 30 分', () => {
    expect(reportMaxScore('paper1', 'SL')).toBe(20);
    expect(reportMaxScore('paper1', 'HL')).toBe(40);
    expect(reportMaxScore('paper2', 'SL')).toBe(30);
    expect(reportMaxScore('paper2', 'HL')).toBe(30);
  });
});
