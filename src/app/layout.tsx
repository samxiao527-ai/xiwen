import type { Metadata, Viewport } from 'next';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { ProductHistoryProvider } from '@/components/product-history';
import './tokens.css';
import './globals.css';
import './marketing.css';
import './product-shell.css';

export const metadata: Metadata = {
  title: { default: '析文 · IB 中文 A 写作私教', template: '%s · 析文' },
  description: '依据 IB 官方评分标准，为中文 A 学生提供可核查的作文反馈与带出处答疑。',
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
