import { GUIDE_VERSION, type AssessmentType } from '@/lib/domain';
import type { Citation, KnowledgeChunk } from './types';

export function citationLabel(item: Citation): string {
  return `出处：《${item.title}》第 ${item.pageStart}${item.pageEnd !== item.pageStart ? `–${item.pageEnd}` : ''} 页`;
}

export function toSafeCitation(chunk: KnowledgeChunk): Citation {
  const excerpt = chunk.kind === 'sample'
    ? [...chunk.text.replace(/\s+/g, ' ')].slice(0, 25).join('')
    : chunk.text.slice(0, 800);
  return {
    chunkId: chunk.id,
    sourceId: chunk.sourceId,
    title: chunk.kind === 'official_rubric' ? `官方评分标准 · ${chunk.chapter}` : chunk.chapter,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    excerpt,
    kind: chunk.kind,
  };
}

export function validateCitationIds(
  ids: string[],
  allowed: KnowledgeChunk[],
  expected?: { assessmentType: AssessmentType; criterion: string },
): Citation[] {
  if (new Set(ids).size !== ids.length) throw new Error('引用重复');
  const byId = new Map(allowed.map((chunk) => [chunk.id, chunk]));

  return ids.map((id) => {
    const chunk = byId.get(id);
    if (!chunk?.active) throw new Error(`无效或停用引用：${id}`);
    if (expected) {
      if (
        chunk.kind !== 'official_rubric' ||
        chunk.assessmentType !== expected.assessmentType ||
        chunk.criterion !== expected.criterion ||
        chunk.guideVersion !== GUIDE_VERSION
      ) {
        throw new Error(`评分引用不匹配：${id}`);
      }
    }
    return toSafeCitation(chunk);
  });
}
