'use client';

import { useEffect, useRef, useState } from 'react';

export function useMessageEntry(active = true) {
  const [entered, setEntered] = useState(false);
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!active) return;
    // 使用 requestAnimationFrame 确保 DOM 已绘制，再触发动画
    const frame = requestAnimationFrame(() => {
      setEntered(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  return { ref, entered: entered || !active };
}
