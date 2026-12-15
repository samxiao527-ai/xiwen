'use client';

import { useEffect, useRef, useState } from 'react';
import { getRevealStep, splitGraphemes } from '@/lib/typewriter';

interface UseTypewriterOptions {
  text: string;
  enabled?: boolean;
  charDelay?: number;
  paragraphDelay?: number;
  isStreaming?: boolean;
}

export function useTypewriter({
  text,
  enabled = true,
  charDelay = 22,
  paragraphDelay = 110,
  isStreaming = false,
}: UseTypewriterOptions) {
  const [displayed, setDisplayed] = useState(enabled ? '' : text);
  const [isComplete, setIsComplete] = useState(!enabled);
  const [reducedMotion, setReducedMotion] = useState(false);
  const sourceRef = useRef(enabled ? '' : text);
  const indexRef = useRef(0);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setReducedMotion(query.matches);
    updatePreference();
    query.addEventListener('change', updatePreference);
    return () => query.removeEventListener('change', updatePreference);
  }, []);

  useEffect(() => {
    const shouldReduceMotion = reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!enabled || shouldReduceMotion) {
      sourceRef.current = text;
      indexRef.current = splitGraphemes(text).length;
      const frame = requestAnimationFrame(() => {
        setDisplayed(text);
        setIsComplete(true);
      });
      return () => cancelAnimationFrame(frame);
    }

    if (!text.startsWith(sourceRef.current)) indexRef.current = 0;
    sourceRef.current = text;

    const characters = splitGraphemes(text);
    if (indexRef.current > characters.length) indexRef.current = 0;
    let cancelled = false;
    let timer: number | undefined;

    const reveal = () => {
      if (cancelled) return;
      const step = getRevealStep(characters, indexRef.current, charDelay, paragraphDelay);
      indexRef.current = step.nextIndex;
      setDisplayed(characters.slice(0, step.nextIndex).join(''));
      setIsComplete(step.isComplete);
      if (!step.isComplete) timer = window.setTimeout(reveal, step.delay);
    };

    timer = window.setTimeout(reveal, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [text, enabled, reducedMotion, charDelay, paragraphDelay]);

  return {
    displayed,
    isComplete,
    showCursor: enabled && !reducedMotion && (!isComplete || isStreaming),
  };
}
