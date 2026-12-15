import type { Metadata } from 'next';
import { LegalPage, LegalSection } from '@/components/legal-page';

export const metadata: Metadata = {
  title: '服务条款',
  description: '使用析文前请阅读的服务条款。',
};

const SUPPORT_EMAIL = 'samxiaolexora@outlook.com';

export default function TermsPage() {
  return (
    <LegalPage title="服务条款">
      <LegalSection title="服务内容">
        <p>
          析文为 IB 中文 A「语言与文学」2021 考纲（Paper 1 / Paper 2）学生提供写作反馈：
          免费答疑（每日 5 次，解释概念、分析一个具体问题并提供出处），以及付费的单篇详细报告（99 元/篇）
          与 90 天 8 篇套餐（699 元），包含 Criterion A–D 评分、逐段评语、修改方向与报告内追问。
        </p>
      </LegalSection>

      <LegalSection title="账号与同意">
        <p>注册时需设置密码并完成邮箱验证，之后使用邮箱和密码登录。注册前需勾选同意本条款、《隐私政策》与《退款规则》；条款版本更新后，我们会在你下次使用前就新版本重新征得同意。</p>
      </LegalSection>

      <LegalSection title="学术诚信与使用边界">
        <p>本服务帮助你理解反馈、修改自己的作品，<strong>不代写</strong>：</p>
        <ul className="list-disc pl-6">
          <li>不生成可直接冒充你本人作品提交的完整作文，不提供考试作弊帮助。</li>
          <li>免费答疑不提供整篇 Criterion A–D 评分、全文逐段评语或完整修改计划。</li>
          <li>你应对提交内容的原创性与学习成果的学术诚信负责。</li>
        </ul>
      </LegalSection>

      <LegalSection title="AI 反馈的边界">
        <p>
          报告与答疑由 AI 生成并在页面中明确标识，可能存在错误。所有评分、评语与建议仅供参考，
          <strong>不能替代教师的最终评价</strong>；我们不承诺任何提分效果。
        </p>
      </LegalSection>

      <LegalSection title="未成年人">
        <p>本服务面向 IB DP 学生（通常 16–19 岁）。未满 18 岁的学生应在监护人同意与指导下注册和使用；监护人可通过客服邮箱行使相关数据权利。</p>
      </LegalSection>

      <LegalSection title="付费与退款">
        <p>成功生成一份新的详细报告才核销一次；查看、导出与报告内追问不重复核销；生成失败自动返还核销次数；不自动续费。退款口径见<a className="underline underline-offset-4" href="/refunds">《退款规则》</a>，支付前会再次展示。</p>
      </LegalSection>

      <LegalSection title="条款变更">
        <p>条款更新时会提升版本号并重新征得同意；不同意新版本的，可以停止使用并注销账号。</p>
      </LegalSection>

      <LegalSection title="联系我们">
        <p>
          客服邮箱：
          <a className="underline underline-offset-4" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
      </LegalSection>
    </LegalPage>
  );
}
