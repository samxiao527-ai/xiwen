import { describe, expect, it } from 'vitest';
import { toSafeCitation, validateCitationIds } from '@/lib/knowledge/citations';
import type { KnowledgeChunk } from '@/lib/knowledge/types';

const rubric: KnowledgeChunk = {
  id: 'rubric-2021-paper1-A', sourceId: 'official-langlit-2021', text: '标准 A 的完整评分细则',
  pageStart: 53, pageEnd: 54, chapter: '试卷一·标准 A', tags: [], kind: 'official_rubric',
  assessmentType: 'paper1', criterion: 'A', guideVersion: 'language-literature-2021', active: true,
};

describe('引用核验', () => {
  it('接受对应当前考纲、卷别和 Criterion 的引用', () => {
    const result = validateCitationIds([rubric.id], [rubric], { assessmentType: 'paper1', criterion: 'A' });
    expect(result[0]).toMatchObject({ chunkId: rubric.id, pageStart: 53, kind: 'official_rubric' });
  });

  it.each([
    ['不存在的 id', 'missing', rubric],
    ['停用资料', rubric.id, { ...rubric, active: false }],
    ['错卷别', rubric.id, { ...rubric, assessmentType: 'paper2' as const }],
    ['错 Criterion', rubric.id, { ...rubric, criterion: 'B' as const }],
    ['旧考纲', rubric.id, { ...rubric, guideVersion: 'old' }],
    ['普通教材冒充评分标准', rubric.id, { ...rubric, kind: 'textbook' as const }],
  ])('拒绝%s', (_name, id, chunk) => {
    expect(() => validateCitationIds([id], [chunk], { assessmentType: 'paper1', criterion: 'A' })).toThrow();
  });

  it('范文 citation 不暴露完整原文且定位片段不超过 25 字', () => {
    const sample: KnowledgeChunk = { ...rubric, id: 'sample-1', kind: 'sample', text: '范'.repeat(200) };
    const citation = toSafeCitation(sample);
    expect(citation.excerpt).toHaveLength(25);
    expect(citation.excerpt).not.toBe(sample.text);
  });
});
