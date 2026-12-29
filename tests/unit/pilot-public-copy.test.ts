import { existsSync, readFileSync } from 'node:fs';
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
  it('服务条款说明机构开通、历史记录与付费答疑，不含个人购买或退款承诺', () => {
    const html = renderToStaticMarkup(createElement(TermsPage));

    expect(html).toContain('机构试点');
    expect(html).toContain('详细报告权限由机构为试点账号开通');
    expect(html).toContain('学习答疑为付费服务');
    expect(html).toContain('需登录账号使用');
    expect(html).not.toContain('免费答疑');
    expect(html).toContain('历史学习记录');
    for (const text of ['99 元', '699 元', '购买', '退款', '自动续费', '核销']) {
      expect(html).not.toContain(text);
    }
    expect(html).not.toContain('href="/refunds"');
  });

  it('隐私政策说明机构权限与数据保存，不含支付过渡文案', () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));

    expect(html).toContain('北京析文科技有限公司');
    expect(html).toContain('机构试点');
    expect(html).toContain('详细报告权限');
    expect(html).toContain('历史学习记录');
    expect(html).toContain('学习答疑为付费服务');
    expect(html).not.toContain('免费答疑');
    expect(html).toContain('数据训练与模型改进');
    expect(html).toContain('href="/terms/training"');
    expect(html).toContain('按《数据训练条款》经你同意后用于模型训练与改进');
    expect(html).toContain('账号信息：邮箱地址、账号标识、注册与登录记录');
    expect(html).toContain('使用日志：功能使用记录、任务与用量记录、访问日志（含 IP 地址');
    expect(html).toContain('去标识化处理');
    expect(html).toContain('对 AI 模型进行训练或微调');
    expect(html).toContain('截至本政策生效日，我们尚未使用你的作文、对话或其他个人内容对模型进行训练或微调');
    expect(html).toContain('你可以通过客服邮箱要求撤回对《数据训练条款》的同意或注销账号');
    expect(html).toContain('已经用于训练并固化到模型参数中的信息，在技术上无法逐条删除或回退');
    expect(html).toContain('未满 18 周岁的用户应在监护人同意与指导下注册和使用，并在取得监护人同意后勾选同意《数据训练条款》');
    for (const text of ['数据改进计划', '默认关闭', '仅在开启', '在账户菜单开启或关闭', '不用于模型训练']) {
      expect(html).not.toContain(text);
    }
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
    expect(userMenu).not.toContain('数据改进计划');
    expect(userMenu).not.toContain('/api/account/data-improvement');
    expect(userMenu).not.toContain('role="switch"');
  });

  it('数据改进计划开关、接口与逻辑已下线，隐私政策不再保留该计划入口', () => {
    expect(existsSync(path.join(process.cwd(), 'src/app/api/account/data-improvement/route.ts'))).toBe(false);
    expect(existsSync(path.join(process.cwd(), 'src/lib/account/data-improvement.ts'))).toBe(false);
    const css = source('src/app/user-menu.css');
    expect(css).not.toContain('user-menu-data-plan');
    expect(css).not.toContain('user-menu-switch');
    expect(css).not.toContain('user-menu-group--data');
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

  it('样例页与两种报告工作区只保留登录入口，不再出现免费答疑或机构批改入口', () => {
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
      expect(html).toMatch(/<a[^>]*href="\/login"[^>]*>登录后继续使用<\/a>/);
      expect(html).not.toContain('免费答疑');
      expect(html).not.toContain('机构试点详细批改');
      expect(html).not.toContain('href="/chat"');
    }
  });

  it('同意条不含退款链接，法律版本更新触发既有用户重新同意', () => {
    const consent = source('src/components/consent-gate.tsx');
    const terms = source('src/lib/account/terms.ts');

    expect(consent).not.toContain('/refunds');
    expect(consent).not.toContain('退款规则');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-29');
    expect(terms).not.toContain('退款规则');
  });
});
