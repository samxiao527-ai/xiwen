import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const pathExists = (path: string) => existsSync(resolve(root, path));

describe('个人支付退出', () => {
  it('移除个人支付、权益、购买组件和公开退款路由源码', () => {
    const retiredPaths = [
      'src/lib/billing',
      'src/lib/entitlements',
      'src/app/api/billing',
      'src/app/refunds',
      'src/components/billing',
      'scripts/reconcile-billing.ts',
    ];

    expect(retiredPaths.filter(pathExists)).toEqual([]);
  });

  it('移除个人支付链路的专用测试', () => {
    const retiredTests = [
      'tests/e2e/billing-flow.spec.ts',
      'tests/integration/billing-fulfillment.test.ts',
      'tests/integration/billing-orders.test.ts',
      'tests/integration/billing-webhook.test.ts',
      'tests/integration/entitlements.test.ts',
      'tests/integration/paid-reports.test.ts',
      'tests/security/billing-webhook-body-limit.test.ts',
      'tests/unit/billing-catalog.test.ts',
      'tests/unit/billing-fake-provider.test.ts',
      'tests/unit/billing-fulfillment.test.ts',
      'tests/unit/billing-reconcile.test.ts',
      'tests/unit/billing-refunds.test.ts',
      'tests/unit/billing-wechat-provider.test.ts',
    ];

    expect(retiredTests.filter(pathExists)).toEqual([]);
  });

  it('生产与环境配置不再声明微信、Fake Provider 或退款配置', () => {
    const configFiles = ['.env.example', 'scripts/env.ts', 'next.config.ts'];
    const paymentConfig = /BILLING_|WECHAT_PAY_|REFUND_(?:URL|CONFIG|API)/;

    const configuredFiles = configFiles.filter(
      (path) => pathExists(path) && paymentConfig.test(readFileSync(resolve(root, path), 'utf8')),
    );
    expect(configuredFiles).toEqual([]);
  });
});
