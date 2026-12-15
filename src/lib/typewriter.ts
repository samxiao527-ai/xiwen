const MIN_INTERVAL_MS = 10;
const MAX_REVEAL_MS = 6_000;
const SENTENCE_PAUSE_MS = 64;
const CLAUSE_PAUSE_MS = 24;
const PAUSE_TEXT_LIMIT = 200;

const graphemeSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
  : null;

export interface RevealStep {
  nextIndex: number;
  delay: number;
  isComplete: boolean;
}

export function splitGraphemes(text: string): string[] {
  if (!graphemeSegmenter) return Array.from(text);
  return Array.from(graphemeSegmenter.segment(text), ({ segment }) => segment);
}

export function getRevealStep(
  characters: string[],
  currentIndex: number,
  charDelay = 22,
  paragraphDelay = 110,
): RevealStep {
  const total = characters.length;
  const index = Math.min(Math.max(0, currentIndex), total);
  if (index >= total) return { nextIndex: total, delay: 0, isComplete: true };

  const interval = Math.max(MIN_INTERVAL_MS, Math.min(Math.max(1, charDelay), MAX_REVEAL_MS / total));
  const nextIndex = index + 1;
  let delay = interval;

  if (total <= PAUSE_TEXT_LIMIT && nextIndex < total) {
    const lastCharacter = characters[nextIndex - 1] ?? '';
    if (/^\n+$/.test(lastCharacter)) delay += paragraphDelay;
    else if (/[。！？!?]$/.test(lastCharacter)) delay += SENTENCE_PAUSE_MS;
    else if (/[，；：,;:]$/.test(lastCharacter)) delay += CLAUSE_PAUSE_MS;
  }

  return { nextIndex, delay, isComplete: nextIndex >= total };
}
