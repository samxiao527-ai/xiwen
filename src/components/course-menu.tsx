'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';

export function CourseMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="course-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="course-menu-trigger"
        aria-label="课程菜单：析文 · IB 中文 A"
        aria-expanded={open}
        aria-controls="course-menu-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <span>析文 · IB 中文 A</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="course-menu-panel" id="course-menu-panel">
          <p className="course-menu-label">当前课程</p>
          <p className="course-menu-name">IB 中文 A · 语言与文学</p>
          <p className="course-menu-note">当前仅开放此课程</p>
          <Link className="course-menu-item" href="/chat?new=1" onClick={() => setOpen(false)}>
            <Plus size={16} aria-hidden="true" />
            新建会话
          </Link>
        </div>
      ) : null}
    </div>
  );
}
