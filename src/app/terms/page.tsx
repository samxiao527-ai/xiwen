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
          学习答疑（付费服务，需登录账号使用；每日 5 次，解释概念、分析一个具体问题并提供出处），以及机构试点详细报告，
          包含 Criterion A–D 评分、逐段评语、修改方向与报告内追问。详细报告权限由机构为试点账号开通。
        </p>
      </LegalSection>

      <LegalSection title="账号与同意">
        <p>注册时需设置密码并完成邮箱验证，之后使用邮箱和密码登录。注册前需勾选同意本条款、《隐私政策》与《数据训练条款》；未同意当前版本《数据训练条款》的，无法完成注册或登录，也无法使用需要登录的功能。《数据训练条款》更新后，我们会在你下次登录时就新版本重新征得同意；本条款与《隐私政策》版本更新后，我们会在你下次使用前重新征得同意。</p>
      </LegalSection>

      <LegalSection title="学术诚信与使用边界">
        <p>本服务帮助你理解反馈、修改自己的作品，不代写：</p>
        <ul className="list-disc pl-6">
          <li>不生成可直接冒充你本人作品提交的完整作文，不提供考试作弊帮助。</li>
          <li>学习答疑不提供整篇 Criterion A–D 评分、全文逐段评语或完整修改计划。</li>
          <li>你应对提交内容的原创性与学习成果的学术诚信负责。</li>
        </ul>
      </LegalSection>

      <LegalSection title="AI 反馈的边界">
        <p>
          报告与答疑由 AI 生成并在页面中明确标识，可能存在错误。所有评分、评语与建议仅供参考，
          不能替代教师的最终评价；我们不承诺任何提分效果。
        </p>
      </LegalSection>

      <LegalSection title="未成年人">
        <p>本服务面向 IB DP 学生（通常 16–19 岁）。未满 18 岁的学生应在监护人同意与指导下注册和使用；监护人可通过客服邮箱行使相关数据权利。</p>
      </LegalSection>

      <LegalSection title="机构试点与学习记录">
        <p>详细报告权限由机构为试点账号开通；学习答疑为付费服务，需登录账号使用，并沿用每日配额。权限撤销后不能创建、运行或重试新报告，但本人历史学习记录、作文、改写、对话和导出仍可使用。</p>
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
