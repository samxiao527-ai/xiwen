'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { History } from 'lucide-react';
import { useProductHistory } from './product-history';

export function ProductNav({ session }: { session: React.ReactNode }) {
  const pathname = usePathname();
  const { open, isMobile, toggle } = useProductHistory();
  const isChat = pathname === '/chat' || pathname === '/ask';
  const isReports = pathname.startsWith('/reports') && pathname !== '/sample-report';
  const isPortfolio = pathname.startsWith('/portfolio');
  const hasHistory = isChat || isReports;

  return (
    <nav className="product-nav" aria-label="产品导航">
      <div className="product-nav__modes">
        <Link href="/chat" aria-current={isChat ? 'page' : undefined}>工作台</Link>
        <Link href="/reports/new" aria-current={isReports ? 'page' : undefined}>作文报告</Link>
        <Link href="/portfolio" aria-current={isPortfolio ? 'page' : undefined}>学习档案</Link>
      </div>
      <div className="product-nav__actions">
        {hasHistory ? (
          <button
            className="product-history-trigger"
            type="button"
            aria-label="记录"
            aria-expanded={open}
            aria-controls={isMobile ? (isChat ? 'conversation-drawer' : 'report-history-drawer') : (isChat ? 'conversation-sidebar' : 'report-history-sidebar')}
            onClick={toggle}
          >
            <History size={17} aria-hidden="true" />
            <span>记录</span>
          </button>
        ) : null}
        {session}
      </div>
    </nav>
  );
}
