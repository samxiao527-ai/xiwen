import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AuthPanel } from '@/components/auth-panel';
import { EssayComposer } from '@/components/essay-composer';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { MarketingHome } from '@/components/marketing/marketing-home';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { UploadField } from '@/components/upload-field';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));

describe('机构试点、注册与关键前端体验', () => {
  it('营销首页以机构试点和合作为 CTA，并保留样例与免费答疑', () => {
    const html = renderToStaticMarkup(createElement(MarketingHome));
    expect(html).toContain('申请机构试点');
    expect(html.match(/href="mailto:samxiaolexora@outlook.com"/g)).toHaveLength(1);
    expect(html).toContain('href="/sample-report"');
    expect(html).toContain('打开完整样例');
    expect(html).toContain('href="/chat"');
    expect(html).toContain('先试试免费答疑');
    expect(html).not.toContain('批改我的作文');
    for (const text of ['Paper 1', 'Paper 2', '通常 60 秒', '总评', '原文证据', '逐段建议']) expect(html).toContain(text);
  });

  it('营销页脚提供学校演示入口、法律链接与 AI 反馈说明', () => {
    const html = renderToStaticMarkup(createElement(MarketingFooter));
    expect(html).toContain('START SMALL PROVE WHAT WORKS');
    expect(html).toContain('让反馈有据可依');
    expect(html).toContain('预约学校演示');
    expect(html.match(/href="mailto:samxiaolexora@outlook.com"/g)).toHaveLength(2);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('AI 反馈仅供学习参考 不替代教师评价');
  });

  it('MarketingNav 主 CTA 统一为机构试点咨询', () => {
    const html = renderToStaticMarkup(createElement(MarketingNav, { session: '登录' }));
    expect(html).toContain('href="mailto:samxiaolexora@outlook.com"');
    expect(html).toContain('机构试点');
    expect(html).not.toContain('批改我的作文');
  });

  it('AuthPanel 说明机构开通边界，注册同意不再包含退款规则', () => {
    const register = renderToStaticMarkup(createElement(AuthPanel, { initialView: 'register', next: '/reports/new' }));
    const login = renderToStaticMarkup(createElement(AuthPanel, { next: '/reports/new' }));
    expect(register).toContain('注册并发送验证邮件');
    expect(register).toMatch(/role="tab" aria-selected="true"[^>]*>注册/);
    expect(register).toContain('详细报告权限由机构为试点账号开通');
    expect(register).toContain('免费答疑');
    expect(register).not.toContain('退款规则');
    expect(register).not.toContain('href="/refunds"');
    expect(login).not.toContain('注册并发送验证邮件');
  });

  it('注册成功指引包含邮件、垃圾邮件、验证链接与安全回跳', async () => {
    const authModule = await import('@/components/auth-panel') as typeof import('@/components/auth-panel') & {
      RegistrationSuccess?: ComponentType<{ next: string; busy: boolean; onResend: () => void }>;
    };
    expect(authModule.RegistrationSuccess).toBeDefined();
    const html = renderToStaticMarkup(createElement(authModule.RegistrationSuccess!, { next: '/reports/new', busy: false, onResend: () => {} }));
    for (const text of ['查收验证邮件并检查垃圾邮件', '点击验证链接', '验证后继续使用', '重新发送验证邮件']) expect(html).toContain(text);
    expect(html).toContain('href="/reports/new"');
  });

  it('上传入口位于对应正文之前并保留粘贴提示', () => {
    const html = renderToStaticMarkup(createElement(EssayComposer, { currentUserId: 'user-1', canGenerateReport: true }));
    expect(html).toContain('上传作文并自动填入，或直接粘贴到下方');
    expect(html.indexOf('id="upload-0"')).toBeLessThan(html.indexOf('id="content-0"'));
  });

  it('非空正文被上传结果替换前必须确认，取消与空正文处理明确', async () => {
    const composerModule = await import('@/components/essay-composer') as typeof import('@/components/essay-composer') & {
      shouldAcceptUploadedText?: (currentText: string, confirmReplacement: () => boolean) => boolean;
    };
    expect(composerModule.shouldAcceptUploadedText).toBeDefined();
    const confirm = vi.fn(() => false);
    expect(composerModule.shouldAcceptUploadedText!('', confirm)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(composerModule.shouldAcceptUploadedText!('已有正文', confirm)).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(composerModule.shouldAcceptUploadedText!('已有正文', () => true)).toBe(true);
  });

  it('UploadField disabled 同时禁用文件输入与选择按钮', () => {
    const html = renderToStaticMarkup(createElement(UploadField, { id: 'upload-test', disabled: true, onText: () => {} }));
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
