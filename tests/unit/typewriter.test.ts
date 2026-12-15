import { describe, expect, it } from 'vitest';
import { getRevealStep, splitGraphemes } from '@/lib/typewriter';

describe('typewriter reveal', () => {
  it('reveals exactly one grapheme at a time', () => {
    const characters = splitGraphemes('第一句完整输出。第二句继续输出。');
    const step = getRevealStep(characters, 0);

    expect(step.nextIndex).toBe(1);
    expect(step.isComplete).toBe(false);
  });

  it('accelerates long responses without revealing extra characters per step', () => {
    const shortStep = getRevealStep(splitGraphemes('短回复'), 0);
    const longStep = getRevealStep(splitGraphemes('长'.repeat(1_200)), 0);

    expect(shortStep.nextIndex).toBe(1);
    expect(longStep.nextIndex).toBe(1);
    expect(longStep.delay).toBeLessThan(shortStep.delay);
  });

  it('does not split grapheme clusters', () => {
    expect(splitGraphemes('A👨‍👩‍👧‍👦B')).toEqual(['A', '👨‍👩‍👧‍👦', 'B']);
  });

  it('adds a restrained pause after a sentence in a short response', () => {
    const characters = splitGraphemes('好。下一句');
    const regular = getRevealStep(characters, 0);
    const sentenceEnd = getRevealStep(characters, 1);

    expect(sentenceEnd.nextIndex).toBe(2);
    expect(sentenceEnd.delay).toBeGreaterThan(regular.delay);
  });

  it('finishes immediately when every grapheme is visible', () => {
    const characters = splitGraphemes('完成');
    const step = getRevealStep(characters, characters.length);

    expect(step).toEqual({ nextIndex: characters.length, delay: 0, isComplete: true });
  });
});
