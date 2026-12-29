import Link from 'next/link';

export function MarketingFooter() {
  return (
    <footer className="lex-footer">
      <div className="lex-footer-bar">
        <div className="lex-footer-bar-inner lex-reveal">
          <p className="lex-footer-wordmark" aria-hidden="true">LEXORA</p>
          <nav className="lex-footer-links" aria-label="页脚导航">
            <Link href="/#learning-analysis">学习分析</Link>
            <Link href="/#capabilities">产品能力</Link>
            <Link href="/privacy">隐私政策</Link>
            <Link href="/terms">服务条款</Link>
          </nav>
          <p className="lex-footer-meta">
            <span>© 2026 北京析文科技有限公司</span>
            <span>AI 反馈仅供学习参考 不替代教师评价</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
