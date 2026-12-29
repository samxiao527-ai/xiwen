'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const items = [
  { label: '学习分析', href: '/#learning-analysis' },
  { label: '产品能力', href: '/#capabilities' },
];

export function MarketingNav({ session }: { session: ReactNode }) {
  const [open, setOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  // 登录入口统一放在右上角导航；登录页本身不再重复显示登录。
  const showSession = pathname !== '/login';

  return (
    <nav
      className="marketing-nav"
      aria-label="主导航"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        setOpen(false);
        menuButtonRef.current?.focus();
      }}
    >
      <button
        ref={menuButtonRef}
        className="marketing-menu-button"
        type="button"
        aria-expanded={open}
        aria-controls="marketing-navigation"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? '关闭' : '菜单'}
      </button>
      <div id="marketing-navigation" className={`marketing-nav-links${open ? ' is-open' : ''}`}>
        {items.map((item) => (
          <Link key={item.href} href={item.href} onClick={() => setOpen(false)}>
            {item.label}
          </Link>
        ))}
        {showSession ? <div className="marketing-nav-session" onClick={() => setOpen(false)}>{session}</div> : null}
      </div>
    </nav>
  );
}
