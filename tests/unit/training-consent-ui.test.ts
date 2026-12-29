import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuthPanel } from '@/components/auth-panel';
import { ResetPasswordPanel } from '@/components/reset-password-panel';
import TrainingTermsPage from '@/app/terms/training/page';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';

describe('数据训练条款勾选入口', () => {
  it('登录表单默认不勾选数据训练条款，并链接到条款正文', () => {
    const html = renderToStaticMarkup(createElement(AuthPanel, { next: '/chat' }));
    expect(html).toContain('id="login-consent"');
    expect(html).toMatch(/<input[^>]*id="login-consent"[^>]*type="checkbox"/);
    expect(html).not.toMatch(/id="login-consent"[^>]*checked/);
    expect(html).toContain('href="/terms/training"');
    expect(html).toContain('数据训练条款');
    expect(html).not.toContain('服务条款');
  });

  it('注册表单勾选同时覆盖服务条款、隐私政策与数据训练条款', () => {
    const html = renderToStaticMarkup(createElement(AuthPanel, { initialView: 'register', next: '/chat' }));
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms/training"');
    expect(html).not.toMatch(/id="login-consent"[^>]*checked/);
  });

  it('重设密码表单默认不勾选数据训练条款', () => {
    const html = renderToStaticMarkup(createElement(ResetPasswordPanel, { next: '/chat' }));
    expect(html).toContain('id="reset-consent"');
    expect(html).not.toMatch(/id="reset-consent"[^>]*checked/);
    expect(html).toContain('href="/terms/training"');
  });
});

describe('数据训练条款正文', () => {
  it('覆盖账号信息、作文批改、答疑对话与使用日志等全部数据，并写明训练用途、未成年人与撤回渠道', () => {
    const html = renderToStaticMarkup(createElement(TrainingTermsPage));
    for (const text of [
      '数据训练条款', '账号信息', '作文与批改内容', '答疑与分析记录', '使用日志', '你主动提供的反馈',
      '模型训练与微调', '去标识化', '未成年人', '撤回同意', `版本：${CURRENT_TRAINING_TERMS_VERSION}`,
    ]) {
      expect(html).toContain(text);
    }
  });
});
