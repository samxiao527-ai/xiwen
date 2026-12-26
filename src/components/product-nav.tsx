'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function ProductNav({ session }: { session: React.ReactNode }) {
  const pathname = usePathname();
  const isChat = pathname === '/chat' || pathname === '/ask';
  const isReports = pathname.startsWith('/reports') && pathname !== '/sample-report';

  return (
    <nav className="product-nav" aria-label="产品导航">
      <div className="product-nav__modes">
        <Link href="/chat" aria-current={isChat ? 'page' : undefined}>工作台</Link>
        <Link href="/reports/new" aria-current={isReports ? 'page' : undefined}>作文报告</Link>
      </div>
      <div className="product-nav__actions">
        {session}
      </div>
    </nav>
  );
}
