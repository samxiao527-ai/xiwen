import type { KnowledgeChunk } from './types';

const LIMIT = 25;

export function normalizeForComparison(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function findSampleOverlap(
  text: string,
  samples: KnowledgeChunk[],
): { length: number; sourceId: string } | null {
  const candidate = normalizeForComparison(text);
  if (candidate.length <= LIMIT) return null;
  const owners = new Map<string, string>();

  for (const sample of samples.filter((chunk) => chunk.kind === 'sample')) {
    const original = normalizeForComparison(sample.text);
    for (let index = 0; index + LIMIT + 1 <= original.length; index += 1) {
      owners.set(original.slice(index, index + LIMIT + 1), sample.sourceId);
    }
  }

  for (let index = 0; index + LIMIT + 1 <= candidate.length; index += 1) {
    const key = candidate.slice(index, index + LIMIT + 1);
    const sourceId = owners.get(key);
    if (!sourceId) continue;
    let length = LIMIT + 1;
    while (
      index + length < candidate.length &&
      owners.has(candidate.slice(index + length - LIMIT, index + length + 1))
    ) {
      length += 1;
    }
    return { length, sourceId };
  }
  return null;
}

export function guardGeneratedText(text: string, samples: KnowledgeChunk[]): string {
  const overlap = findSampleOverlap(text, samples);
  if (overlap) throw new Error(`输出包含超过 25 字范文原文（来源 ${overlap.sourceId}）`);
  return text;
}
