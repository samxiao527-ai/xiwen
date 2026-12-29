import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EssayComposer } from '@/components/essay-composer';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

function composer(canGenerateReport: boolean) {
  return renderToStaticMarkup(createElement(EssayComposer, {
    currentUserId: 'user-1',
    canGenerateReport,
  }));
}

function pageSource(relativePath: string) {
  return readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

function expectNoPersonalPurchase(content: string) {
  for (const text of ['99 元', '699 元', '自动续费', '购买', '套餐', '本次消耗', '剩余 0 次', '消耗 1 次']) {
    expect(content).not.toContain(text);
  }
  expect(content).not.toContain('/api/billing/');
}

describe('机构试点报告表单', () => {
  it('未授权时保留作文、上传与草稿，提示机构开通并禁用新报告提交', () => {
    const html = composer(false);

    expect(html).toContain('机构试点功能，请联系机构管理员开通');
    expect(html).toContain('id="source-0"');
    expect(html).toContain('id="upload-0"');
    expect(html).toContain('id="content-0"');
    expect(html).toContain('保存草稿');
    expect(html).toMatch(/<button(?=[^>]*type="submit")(?=[^>]*disabled="")[^>]*>生成详细报告<\/button>/);
    expect(html).toContain('href="/chat"');
    expect(html).toContain('返回学习答疑');
    expect(html).not.toContain('免费答疑');
    expect(html).not.toContain('你仍可填写作文、上传文件和保存草稿。');
    expectNoPersonalPurchase(html);
  });

  it('授权时可提交且不显示扣次、余额或购买入口', () => {
    const html = composer(true);

    expect(html).not.toContain('机构试点功能，请联系机构管理员开通');
    expect(html).toMatch(/<button(?=[^>]*type="submit")(?![^>]*disabled="")[^>]*>生成详细报告<\/button>/);
    expect(html).toContain('id="source-0"');
    expect(html).toContain('id="upload-0"');
    expect(html).toContain('保存草稿');
    expectNoPersonalPurchase(html);
  });

  it('修改稿按钮不再承诺扣次', () => {
    const html = renderToStaticMarkup(createElement(EssayComposer, {
      currentUserId: 'user-1',
      canGenerateReport: true,
      initialEssayId: 'essay-1',
    }));

    expect(html).toContain('重新批改');
    expect(html).not.toContain('重新批改，消耗 1 次');
    expectNoPersonalPurchase(html);
  });
});

describe('机构试点服务端页面', () => {
  it('新建报告页只注入服务端布尔权限，不读取报告余额', () => {
    const source = pageSource('src/app/reports/new/page.tsx');

    expect(source).toContain("from '@/lib/access/pilot'");
    expect(source).toMatch(/hasPilotReportAccess\(user\.id\)/);
    expect(source).toMatch(/const\s+(?:canGenerateReport\s*=|\[\s*reports\s*,\s*canGenerateReport\s*\]\s*=)/);
    expect(source).toContain('canGenerateReport={canGenerateReport}');
    expect(source).not.toContain('getReportCreditBalance');
    expect(source).not.toContain('remainingCredits');
    expect(source).not.toContain('/api/billing/credits');
  });

  it('本人历史报告按所有权读取，不依赖当前试点权限或旧付费闸门', () => {
    const source = pageSource('src/app/reports/[id]/page.tsx');

    expect(source).toContain('getOwnedReportDetail(admin, user.id, id)');
    expect(source).not.toContain('@/lib/entitlements/service');
    expect(source).not.toContain('requireReportAccess');
    expect(source).not.toContain('hasPilotReportAccess');
    expect(source).not.toContain('CheckoutButtons');
    expectNoPersonalPurchase(source);
  });
});
