import type { Metadata } from 'next';
import { LegalPage, LegalSection } from '@/components/legal-page';

export const metadata: Metadata = {
  title: '退款规则',
  description: '析文付费报告的核销与退款规则。',
};

const SUPPORT_EMAIL = 'samxiaolexora@outlook.com';

export default function RefundsPage() {
  return (
    <LegalPage title="退款规则">
      <LegalSection title="核销规则">
        <ul className="list-disc pl-6">
          <li>成功生成一份新的详细报告才核销一次。</li>
          <li>查看报告、导出数据与报告内追问不重复核销。</li>
          <li>生成失败的报告自动返还核销次数，无需申请。</li>
          <li>所有商品均为一次性购买，<strong>不自动续费</strong>。</li>
        </ul>
      </LegalSection>

      <LegalSection title="单篇报告（99 元）">
        <p>支付后尚未核销（报告未成功生成）的，可申请全额退款；报告成功生成即视为交付，已核销的订单不支持退款。</p>
      </LegalSection>

      <LegalSection title="套餐（699 元 / 8 篇 / 90 天）">
        <p>
          退款金额 = 实付金额 × 未核销篇数 ÷ 8。已核销篇数不退；
          有效期 90 天，到期后仍未核销的篇数同样可按上述比例申请退款。
        </p>
      </LegalSection>

      <LegalSection title="退款流程与时限">
        <p>
          通过客服邮箱
          <a className="underline underline-offset-4" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          提交退款申请（注明账号邮箱与订单信息）。我们在 3 个工作日内响应，
          审核通过后按原支付路径<strong>原路退回</strong>，到账时间以支付渠道为准。
        </p>
      </LegalSection>

      <LegalSection title="说明">
        <p>当前版本尚未开通支付；本规则自付费功能上线起适用，并会在支付前再次展示，而不只出现在页脚。</p>
      </LegalSection>
    </LegalPage>
  );
}
