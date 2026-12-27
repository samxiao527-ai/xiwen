import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TermsPage from '@/app/terms/page';
import PrivacyPage from '@/app/privacy/page';
import SampleReportPage from '@/app/sample-report/page';
import { LongitudinalReportView } from '@/components/longitudinal-report-view';
import { ReportWorkspace } from '@/components/report-workspace/report-workspace';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';

function source(relativePath: string) {
  return readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

describe('机构试点公开文案', () => {
  it('服务条款说明机构开通、历史记录与免费答疑，不含个人支付承诺', () => {
    const html = renderToStaticMarkup(createElement(TermsPage));

    expect(html).toContain('机构试点');
    expect(html).toContain('详细报告权限由机构为试点账号开通');
    expect(html).toContain('免费答疑');
    expect(html).toContain('历史学习记录');
    for (const text of ['99 元', '699 元', '付费', '购买', '退款', '自动续费', '核销']) {
      expect(html).not.toContain(text);
    }
    expect(html).not.toContain('href="/refunds"');
  });

  it('隐私政策说明机构权限与数据保存，不含支付过渡文案', () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));

    expect(html).toContain('机构试点');
    expect(html).toContain('详细报告权限');
    expect(html).toContain('历史学习记录');
    for (const text of ['支付记录', '当前版本未开通支付', '订单数据', '交易字段']) {
      expect(html).not.toContain(text);
    }
  });

  it('页脚和账户菜单移除退款入口及交易字段表述', () => {
    const footer = source('src/components/site-footer.tsx');
    const userMenu = source('src/components/ui/user-menu.tsx');

    for (const content of [footer, userMenu]) {
      expect(content).not.toContain('/refunds');
      expect(content).not.toContain('退款规则');
      expect(content).not.toContain('交易字段');
    }
  });
});


describe('机构试点集成清理', () => {
  it('隐私政策不再承诺已下线的账户导出，并说明学习记忆的逐条管理方式', () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));

    expect(html).toContain('可在学习记忆中修改或逐条删除');
    expect(html).toContain('在学习记忆管理中修改或逐条删除学习记忆');
    expect(html).not.toContain('账号数据导出');
    expect(html).not.toContain('在账户菜单中导出');
    expect(html).not.toContain('导出文件不包含');
    expect(html).not.toContain('在账户菜单中清除学习档案');
  });

  it('样例页与两种报告工作区都提供免费答疑和机构试点详细批改路径', () => {
    const sharedProps = {
      report: sampleReport,
      reportId: 'sample',
      title: '样例报告',
      history: [],
      revisionId: 'sample',
      sample: true,
    };
    const views = [
      renderToStaticMarkup(createElement(SampleReportPage)),
      renderToStaticMarkup(createElement(ReportWorkspace, {
        ...sharedProps,
        gradingInput: sampleGradingInput,
        reflectionTurns: [],
      })),
      renderToStaticMarkup(createElement(LongitudinalReportView, sharedProps)),
    ];

    for (const html of views) {
      expect(html).toMatch(/<a[^>]*href="\/chat"[^>]*>免费答疑<\/a>/);
      expect(html).toMatch(/<a[^>]*href="\/reports\/new"[^>]*>机构试点详细批改<\/a>/);
      expect(html).not.toContain('登录后批改');
    }
  });

  it('同意条不含退款链接，法律版本更新触发既有用户重新同意', () => {
    const consent = source('src/components/consent-gate.tsx');
    const terms = source('src/lib/account/terms.ts');

    expect(consent).not.toContain('/refunds');
    expect(consent).not.toContain('退款规则');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-22');
    expect(terms).not.toContain('退款规则');
  });
});
