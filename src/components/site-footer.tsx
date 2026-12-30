'use client';

import { usePathname } from 'next/navigation';
import { LexoraLogo } from '@/components/brand';
import { MarketingFooter } from '@/components/marketing/marketing-footer';

export function SiteFooter() {
  const pathname = usePathname();
  const isLoginPage = pathname === '/login';
  const isProductPage = ['/chat', '/reports', '/portfolio', '/sample-report'].some((route) => pathname === route || pathname.startsWith(`${route}/`));

  if (pathname === '/') return <MarketingFooter />;

  return (
    <footer className={`site-footer marketing-footer${isLoginPage ? ' is-login-footer' : ''}`}>
      <div className="footer-main">
        <div className="footer-brand">
          <LexoraLogo dark={!isLoginPage && !isProductPage} />
          <p>Lexora 旗下 IB 中文 A 写作反馈与学习分析系统</p>
        </div>
        <nav className="footer-legal" aria-label="法律与隐私">
          <a href="/privacy">隐私政策</a>
          <a href="/terms">服务条款</a>
        </nav>
      </div>
      <div className="footer-note">
        <span>© 2026 北京析文科技有限公司</span>
        <span>修改有方向 AI 反馈不能替代教师最终评价</span>
      </div>
    </footer>
  );
}
