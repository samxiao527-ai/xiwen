import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

const PILOT_CONTACT = 'mailto:samxiaolexora@outlook.com';

export function MarketingFooter() {
  return (
    <footer className="lex-footer">
      <div className="lex-footer-shell">
        <div className="lex-footer-pilot lex-reveal">
          <div className="lex-footer-pilot-copy">
            <p className="lex-footer-eyebrow">START SMALL PROVE WHAT WORKS</p>
            <h2>从一个班开始<br />让反馈有据可依</h2>
            <p className="lex-footer-description">
              <span>以一次聚焦的课堂试点，</span>
              <span>把评分标准、原文证据与修改动作连接起来。</span>
            </p>
          </div>
          <a className="lex-footer-cta" href={PILOT_CONTACT}>
            预约学校演示 <ArrowRight size={17} strokeWidth={1.8} aria-hidden="true" />
          </a>
        </div>
        <p className="lex-footer-wordmark lex-reveal" aria-hidden="true">LEXORA</p>
      </div>
      <div className="lex-footer-bar">
        <div className="lex-footer-bar-inner lex-reveal">
          <nav className="lex-footer-links" aria-label="页脚导航">
            <Link href="/#instant-report">反馈样例</Link>
            <Link href="/#capabilities">产品能力</Link>
            <a href={PILOT_CONTACT}>学校与机构</a>
            <Link href="/privacy">隐私政策</Link>
            <Link href="/terms">服务条款</Link>
          </nav>
          <p className="lex-footer-meta">
            <span>© 2026 Lexora</span>
            <span>AI 反馈仅供学习参考 不替代教师评价</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
