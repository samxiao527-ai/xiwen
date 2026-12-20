'use client';

import { usePathname } from 'next/navigation';
import { LexoraLogo } from '@/components/brand';

export function SiteFooter() {
  const isLoginPage = usePathname() === '/login';

  return (
    <footer className={`site-footer marketing-footer${isLoginPage ? ' is-login-footer' : ''}`}>
      <div className="footer-main">
        <div className="footer-brand">
          <LexoraLogo dark={!isLoginPage} />
          <p>Lexora 旗下 IB 中文 A 写作反馈与学习分析系统</p>
        </div>
        <nav className="footer-legal" aria-label="法律与隐私">
          <a href="/privacy">隐私政策</a>
          <a href="/terms">服务条款</a>
          <a href="/refunds">退款规则</a>
        </nav>
      </div>
      <div className="footer-note">
        <span>© 2026 Lexora</span>
        <span>评分有出处，修改有方向。AI 反馈不能替代教师最终评价。</span>
      </div>
    </footer>
  );
}
