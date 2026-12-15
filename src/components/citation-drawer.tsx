'use client';

import { useEffect, useRef } from 'react';
import type { Citation } from '@/lib/knowledge/types';
import { Button } from '@/components/ui/button';

export function CitationDrawer({ citation, onClose }: { citation: Citation | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (citation && !dialog.open) dialog.showModal();
    if (!citation && dialog.open) dialog.close();
  }, [citation]);

  return (
    <dialog ref={ref} className="citation-dialog" aria-labelledby="citation-title" onClose={onClose} onCancel={(event) => { event.preventDefault(); onClose(); }}>
      {citation ? (
        <>
          <p className="eyebrow">可核查出处</p>
          <h2 id="citation-title">{citation.title}</h2>
          <p className="citation-page">《{citation.title}》第 {citation.pageStart}{citation.pageEnd !== citation.pageStart ? `–${citation.pageEnd}` : ''} 页</p>
          <blockquote>{citation.excerpt}</blockquote>
          {citation.kind === 'sample' ? <p className="field-hint">范文仅展示不超过 25 字的定位片段，完整原文不会发送到浏览器。</p> : null}
          <form method="dialog"><Button type="submit" autoFocus onClick={onClose}>关闭出处</Button></form>
        </>
      ) : null}
    </dialog>
  );
}
