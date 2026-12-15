import { describe, expect, it } from 'vitest';
import { computeRefundableCents, isBillingAdmin } from '@/lib/billing/refunds';

describe('退款金额规则', () => {
  it('单篇：未生成有效报告全额退 9900 分', () => {
    expect(computeRefundableCents('single_report', 0)).toBe(9900);
  });

  it('单篇：已生成 1 篇有效报告不可退', () => {
    expect(computeRefundableCents('single_report', 1)).toBe(0);
    expect(computeRefundableCents('single_report', 2)).toBe(0);
  });

  it('套餐：可退金额 = max(0, 69900 − 9900 × 已成功报告数)', () => {
    expect(computeRefundableCents('bundle_8_reports_90d', 0)).toBe(69900);
    expect(computeRefundableCents('bundle_8_reports_90d', 1)).toBe(60000);
    expect(computeRefundableCents('bundle_8_reports_90d', 3)).toBe(40200);
    expect(computeRefundableCents('bundle_8_reports_90d', 7)).toBe(600);
    expect(computeRefundableCents('bundle_8_reports_90d', 8)).toBe(0);
    expect(computeRefundableCents('bundle_8_reports_90d', 9)).toBe(0);
  });

  it('报告数非法拒绝', () => {
    expect(() => computeRefundableCents('single_report', -1)).toThrow(RangeError);
    expect(() => computeRefundableCents('single_report', 1.5)).toThrow(RangeError);
    expect(() => computeRefundableCents('single_report', Number.NaN)).toThrow(RangeError);
  });

  it('未知 SKU 拒绝', () => {
    expect(() => computeRefundableCents('nope', 0)).toThrow();
  });
});

describe('退款管理员授权', () => {
  it('邮箱在 BILLING_ADMIN_EMAILS 白名单中才是管理员', () => {
    const env = { BILLING_ADMIN_EMAILS: 'admin@example.com, ops@example.com' };
    expect(isBillingAdmin('admin@example.com', env)).toBe(true);
    expect(isBillingAdmin('Admin@Example.com', env)).toBe(true);
    expect(isBillingAdmin('ops@example.com', env)).toBe(true);
    expect(isBillingAdmin('student@example.com', env)).toBe(false);
  });

  it('未配置白名单时任何人都不可能是管理员', () => {
    expect(isBillingAdmin('admin@example.com', {})).toBe(false);
    expect(isBillingAdmin(undefined, { BILLING_ADMIN_EMAILS: 'admin@example.com' })).toBe(false);
  });
});
