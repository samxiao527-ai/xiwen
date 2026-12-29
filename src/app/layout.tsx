import type { Metadata, Viewport } from 'next';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { ProductHistoryProvider } from '@/components/product-history';
import 'katex/dist/katex.min.css';
import './tokens.css';
import './globals.css';
import './marketing.css';
import './login.css';
import './product-shell.css';
import './conversation-sidebar.css';
import './chat-composer.css';
import './chat-workspace.css';
import './essay-composer.css';
import './assistant-reply.css';
import './user-menu.css';

export const metadata: Metadata = {
  title: { default: '析文 IB 中文 A 写作反馈与学习分析', template: '%s · 析文' },
  description: '连接 IB 评分标准 文本证据与修改动作 为中文 A 学习者和教师提供可核查的作文反馈与学习轨迹',
  icons: { icon: '/brand/lexora-icon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#F7F8FA',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <a className="skip-link" href="#content">跳到主要内容</a>
        <ProductHistoryProvider>
          <SiteHeader />
          {children}
        </ProductHistoryProvider>
        <SiteFooter />
      </body>
    </html>
  );
}
