import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AuthPanel } from '@/components/auth-panel';
import { EssayComposer } from '@/components/essay-composer';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { MarketingHome } from '@/components/marketing/marketing-home';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { UploadField } from '@/components/upload-field';

const pathnameState = vi.hoisted(() => ({ value: '/' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => pathnameState.value }));

describe('机构试点、注册与关键前端体验', () => {
  it('营销首页只保留一个机构试点主操作，移除登录大按钮与免费答疑等多余操作', () => {
    const html = renderToStaticMarkup(createElement(MarketingHome));
    expect(html.match(/href="mailto:samxiaolexora@outlook\.com"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*href="mailto:samxiaolexora@outlook\.com"[^>]*>机构试点<\/a>/);
    expect(html).not.toContain('href="/login"');
    expect(html).not.toContain('>登录</a>');
    expect(html).not.toContain('进入工作台');
    expect(html).not.toContain('免费答疑');
    expect(html).not.toContain('先试试');
    expect(html).not.toContain('申请机构试点');
    expect(html).not.toContain('打开完整样例');
    expect(html).not.toContain('href="/chat"');
    expect(html).not.toContain('href="/sample-report"');
    expect(html).toContain('付费服务。登录后围绕课程资料和你的稿件提问');
    expect(html).not.toContain('批改我的作文');
    for (const text of ['Paper 1', 'Paper 2', '通常 60 秒', '总评', '原文证据', '逐段建议']) expect(html).toContain(text);
    for (const text of ['跨对话记忆', 'Criterion B', '分析与评价', 'Paper 1 · 满分 5 分 · 虚构示例', 'Criterion B 分析与评价示例评分轨迹：10 月 8 日第一次对话 2 分，10 月 22 日新对话仍是 2 分，10 月 29 日学生修改后 4 分', 'lex-trace-point is-high', '>2<span>/5</span>', '>4<span>/5</span>', '长期记忆', '只命名手法', '第一次对话 · 析文指出', '10 月 8 日', '只点出了“口语化、情绪化、批判性”这些语言特点，没解释它们怎样影响读者；这一发现被写入长期记忆。', '新对话 · 析文对照', '10 月 22 日', '调出上次的记忆，对照新作文“用了很多比喻，语言更生动”：换了例子，还是只命名手法，没解释读者具体感受到什么。', '下一步', '选一处比喻，写清它让读者具体看到什么，再扣回作者想表达的观点。', '修改后 · 学生改写', '10 月 29 日', '改写为：“作者把记忆比作潮水，让读者感到它不受控制地涌来，更理解作者对故乡的复杂情绪。”']) expect(html).toContain(text);
    for (const text of ['上次错在哪，', '下次它还知道。', '普通 AI', '回答完就结束', '两次放在一起看', '本次发现已记入长期记忆', '想起上次的发现', '作者用了很多比喻，让文章的语言更生动', '作者用了大量水的意象', '不止给出结论', '当前样例总分', '演示数据', '面向学习者', '评分细则对应', '总分变化', '不止接住这一句', 'role="tablist"']) expect(html).not.toContain(text);
  });

  it('营销页脚保留法律链接与 AI 反馈说明，不再提供机构咨询入口', () => {
    const html = renderToStaticMarkup(createElement(MarketingFooter));
    expect(html).not.toContain('mailto:');
    expect(html).not.toContain('预约学校演示');
    expect(html).not.toContain('START SMALL PROVE WHAT WORKS');
    expect(html).toContain('href="/#learning-analysis"');
    expect(html).toContain('href="/#capabilities"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('AI 反馈仅供学习参考 不替代教师评价');
  });

  it('MarketingNav 移除机构试点 CTA；登录入口放在右上角导航，登录页本身不重复显示', () => {
    const session = createElement('a', { className: 'marketing-login-link', href: '/login' }, '登录');
    pathnameState.value = '/';
    const home = renderToStaticMarkup(createElement(MarketingNav, { session }));
    expect(home).not.toContain('mailto:');
    expect(home).not.toContain('机构试点');
    expect(home).not.toContain('marketing-nav-cta');
    expect(home).toContain('marketing-login-link');
    expect(home).toContain('href="/#learning-analysis"');
    expect(home).toContain('href="/#capabilities"');

    pathnameState.value = '/sample-report';
    const publicPage = renderToStaticMarkup(createElement(MarketingNav, { session }));
    expect(publicPage).toContain('marketing-login-link');
    expect(publicPage).not.toContain('marketing-nav-cta');

    pathnameState.value = '/login';
    const loginPage = renderToStaticMarkup(createElement(MarketingNav, { session }));
    expect(loginPage).not.toContain('marketing-login-link');
    expect(loginPage).not.toContain('marketing-nav-cta');
    pathnameState.value = '/';
  });

  it('AuthPanel 只保留登录与注册表单，不出现机构/付费说明或解释性文案', () => {
    const register = renderToStaticMarkup(createElement(AuthPanel, { initialView: 'register', next: '/reports/new' }));
    const login = renderToStaticMarkup(createElement(AuthPanel, { next: '/reports/new' }));
    expect(register).toContain('注册并发送验证邮件');
    expect(register).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>注册/);
    expect(register).toContain('我已阅读并同意');
    expect(register).toContain('href="/terms"');
    expect(register).toContain('href="/privacy"');
    expect(register).toContain('10–72 位字符');
    expect(register).not.toContain('免费答疑');
    expect(register).not.toContain('详细报告权限由机构为试点账号开通');
    expect(register).not.toContain('答疑为付费服务');
    expect(register).not.toContain('个人学习档案');
    expect(register).not.toContain('登录后保存你的学习轨迹');
    expect(register).not.toContain('密码只用于安全认证');
    expect(register).not.toContain('输入邮箱和密码，继续你的学习');
    expect(register).not.toContain('设置密码并完成邮箱验证后，即可开始使用');
    expect(register).not.toContain('退款规则');
    expect(register).not.toContain('href="/refunds"');
    expect(login).not.toContain('注册并发送验证邮件');
    expect(login).toContain('忘记密码');
    expect(login).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>登录/);
    expect(login).not.toContain('登录后保存你的学习轨迹');
    expect(login).not.toContain('auth-lede');
  });

  it('登录表单允许 8 位密码，注册仍要求 10 位', () => {
    const source = readFileSync(new URL('../../src/components/auth-panel.tsx', import.meta.url), 'utf8');
    expect(source).toContain("const minimumPasswordLength = view === 'register' ? 10 : 8;");
    expect(source).toContain('密码至少需要 ${minimumPasswordLength} 位字符。');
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

  it('上传入口坐在作文正文输入框内部，不再单独占一块', () => {
    const html = renderToStaticMarkup(createElement(EssayComposer, { currentUserId: 'user-1', canGenerateReport: true }));
    const frameStart = html.lastIndexOf('class="upload-field essay-input"', html.indexOf('id="content-0"'));
    const uploadIndex = html.indexOf('id="upload-0"');
    expect(frameStart).toBeGreaterThan(-1);
    expect(uploadIndex).toBeGreaterThan(html.indexOf('id="content-0"'));
    expect(html.slice(frameStart, uploadIndex)).toContain('id="content-0"');
    expect(html).not.toContain('上传作文并自动填入');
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
