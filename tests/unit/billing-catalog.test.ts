import { describe, expect, it } from 'vitest';
import { getSkuDefinition, listSkuDefinitions, UnknownSkuError } from '@/lib/billing/catalog';
import { canTransitionOrder, type OrderStatus } from '@/lib/billing/orders';

describe('billing catalog', () => {
  it('单篇详细报告 9900 分，8 篇 90 天套餐 69900 分', () => {
    expect(getSkuDefinition('single_report')).toMatchObject({
      sku: 'single_report',
      amountCents: 9900,
      reportCredits: 1,
      validDays: null,
    });
    expect(getSkuDefinition('bundle_8_reports_90d')).toMatchObject({
      sku: 'bundle_8_reports_90d',
      amountCents: 69900,
      reportCredits: 8,
      validDays: 90,
    });
  });

  it('catalog 仅含这两个 SKU', () => {
    expect(listSkuDefinitions().map((definition) => definition.sku).sort()).toEqual([
      'bundle_8_reports_90d',
      'single_report',
    ]);
  });

  it('未知 SKU 拒绝', () => {
    expect(() => getSkuDefinition('vip_yearly')).toThrow(UnknownSkuError);
    expect(() => getSkuDefinition('')).toThrow(UnknownSkuError);
    expect(() => getSkuDefinition('SINGLE_REPORT')).toThrow(UnknownSkuError);
  });
});

describe('订单状态机', () => {
  const allowed: Array<[OrderStatus, OrderStatus]> = [
    ['pending', 'paid'],
    ['pending', 'failed'],
    ['pending', 'cancelled'],
    ['paid', 'refund_pending'],
    ['refund_pending', 'refunded'],
  ];
  it.each(allowed)('允许 %s → %s', (from, to) => {
    expect(canTransitionOrder(from, to)).toBe(true);
  });

  const rejected: Array<[OrderStatus, OrderStatus]> = [
    ['pending', 'refund_pending'],
    ['pending', 'refunded'],
    ['paid', 'pending'],
    ['paid', 'failed'], // 乱序失败事件不得覆盖已支付
    ['paid', 'cancelled'],
    ['paid', 'refunded'], // 必须经 refund_pending
    ['failed', 'paid'],
    ['cancelled', 'paid'],
    ['refund_pending', 'paid'],
    ['refund_pending', 'failed'],
    ['refunded', 'paid'],
    ['refunded', 'refund_pending'],
  ];
  it.each(rejected)('拒绝 %s → %s', (from, to) => {
    expect(canTransitionOrder(from, to)).toBe(false);
  });

  it('拒绝原地流转', () => {
    for (const status of ['pending', 'paid', 'failed', 'cancelled', 'refund_pending', 'refunded'] as const) {
      expect(canTransitionOrder(status, status)).toBe(false);
    }
  });
});
