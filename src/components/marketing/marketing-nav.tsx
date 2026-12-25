'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const items = [
  { label: '反馈样例', href: '/#instant-report' },
  { label: '产品能力', href: '/#capabilities' },
];

export function MarketingNav({ session }: { session: ReactNode }) {
  const [open, setOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const isLoginPage = usePathname() === '/login';

  return (
    <nav
      className={`marketing-nav${isLoginPage ? ' is-login-page' : ''}`}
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
        {isLoginPage ? null : <div className="marketing-nav-session" onClick={() => setOpen(false)}>{session}</div>}
        <Link className="marketing-nav-cta" href={isLoginPage ? '/' : 'mailto:samxiaolexora@outlook.com'} onClick={() => setOpen(false)}>
          {isLoginPage ? '返回首页' : '机构试点'}
        </Link>
      </div>
    </nav>
  );
}
