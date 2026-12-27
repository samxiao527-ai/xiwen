'use client';

import { useEffect, useState } from 'react';
import { getRevealPlan, revealDelayFor } from '@/lib/chat/reveal';
import { splitGraphemes } from '@/lib/typewriter';

interface UseAnswerRevealOptions {
  text: string;
  /** 仅本次会话新到达的回复为 true；历史消息与重放直接完整呈现。 */
  enabled: boolean;
}

/**
 * 服务端完成校验后，前端按字素渐显最终答案。
 * 初始渲染始终是完整文本，保证 SSR / 水合一致；effect 中再按需从头渐显。
 */
export function useAnswerReveal({ text, enabled }: UseAnswerRevealOptions) {
  const [displayed, setDisplayed] = useState(text);
  const [streaming, setStreaming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let frame: number | undefined;
    let index = 0;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!enabled || !text || reducedMotion) {
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        setDisplayed(text);
        setStreaming(false);
      });
      return () => {
        cancelled = true;
        if (frame !== undefined) cancelAnimationFrame(frame);
      };
    }

    const characters = splitGraphemes(text);
    const plan = getRevealPlan(characters.length);

    const reveal = () => {
      if (cancelled) return;
      index = Math.min(characters.length, index + plan.chunkSize);
      setDisplayed(characters.slice(0, index).join(''));
      if (index >= characters.length) {
        setStreaming(false);
        return;
      }
      const delay = revealDelayFor(characters[index - 1] ?? '', plan.intervalMs);
      timer = window.setTimeout(reveal, delay);
    };

    // 首帧前切到空白再开始逐字渐显，避免先闪一下完整正文。
    frame = requestAnimationFrame(() => {
      if (cancelled) return;
      setDisplayed('');
      setStreaming(true);
      timer = window.setTimeout(reveal, plan.intervalMs);
    });
    return () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [text, enabled]);

  return { displayed, streaming: streaming && displayed !== text };
}
