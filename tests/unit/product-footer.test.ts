import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SiteFooter } from '@/components/site-footer';

let pathname = '/portfolio';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

describe('产品端页脚品牌对比度', () => {
  it('浅色产品页脚使用深色文字的品牌字标', () => {
    pathname = '/portfolio';
    const html = renderToStaticMarkup(createElement(SiteFooter));
    expect(html).toContain('/brand/lexora-logo.svg');
    expect(html).not.toContain('/brand/lexora-logo-dark.svg');
  });

  it('公开样例报告页脚与产品页一致使用深色文字的品牌字标', () => {
    pathname = '/sample-report';
    const html = renderToStaticMarkup(createElement(SiteFooter));
    expect(html).toContain('/brand/lexora-logo.svg');
    expect(html).not.toContain('/brand/lexora-logo-dark.svg');
  });

  it('深色营销页脚使用浅色文字的品牌字标', () => {
    pathname = '/';
    const html = renderToStaticMarkup(createElement(SiteFooter));
    expect(html).toContain('lex-footer-wordmark');
    expect(html).toContain('LEXORA');
  });
});
