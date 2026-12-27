'use client';

import { useEffect, useState } from 'react';
import { getRevealPlan, revealDelayFor } from '@/lib/chat/reveal';
import { splitGraphemes } from '@/lib/typewriter';

interface UseSegmentedRevealOptions {
  texts: string[];
  /** 仅本次会话新到达的回复为 true；历史消息直接完整呈现。 */
  enabled: boolean;
}

/**
 * 结构化回答的逐段渐显：按 texts 顺序逐字揭示（结论 → 要点 → 各分节内容块）。
 * 初始状态为完整文本，保证 SSR / 水合一致；effect 中在首帧前清空再开始揭示。
 */
export function useSegmentedReveal({ texts, enabled }: UseSegmentedRevealOptions) {
  const source = texts.join('\u0000');
  const [displayed, setDisplayed] = useState<string[]>(texts);
  const [streaming, setStreaming] = useState(false);

  useEffect(() => {
    const segments = source === '' ? [] : source.split('\u0000');
    let cancelled = false;
    let timer: number | undefined;
    let frame: number | undefined;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const graphemes = segments.map(splitGraphemes);
    const total = graphemes.reduce((sum, item) => sum + item.length, 0);

    if (!enabled || total === 0 || reducedMotion) {
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        setDisplayed(segments);
        setStreaming(false);
      });
      return () => {
        cancelled = true;
        if (frame !== undefined) cancelAnimationFrame(frame);
      };
    }

    const plan = getRevealPlan(total);
    const counts = segments.map(() => 0);

    const reveal = () => {
      if (cancelled) return;
      let remaining = plan.chunkSize;
      let lastGrapheme = '';
      while (remaining > 0) {
        const index = counts.findIndex((count, segmentIndex) => count < graphemes[segmentIndex].length);
        if (index < 0) break;
        const take = Math.min(remaining, graphemes[index].length - counts[index]);
        counts[index] += take;
        remaining -= take;
        lastGrapheme = graphemes[index][counts[index] - 1] ?? lastGrapheme;
      }
      setDisplayed(graphemes.map((segment, index) => segment.slice(0, counts[index]).join('')));
      const done = counts.every((count, index) => count >= graphemes[index].length);
      if (done) {
        setStreaming(false);
        return;
      }
      timer = window.setTimeout(reveal, revealDelayFor(lastGrapheme, plan.intervalMs));
    };

    frame = requestAnimationFrame(() => {
      if (cancelled) return;
      setDisplayed(segments.map(() => ''));
      setStreaming(true);
      timer = window.setTimeout(reveal, plan.intervalMs);
    });

    return () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [source, enabled]);

  return { displayed, streaming: streaming && displayed.join('\u0000') !== source };
}
