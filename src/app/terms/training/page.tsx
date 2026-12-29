import type { Metadata } from 'next';
import { LegalPage, LegalSection } from '@/components/legal-page';
import { CURRENT_TRAINING_TERMS_VERSION } from '@/lib/account/terms';

export const metadata: Metadata = {
  title: '数据训练条款',
  description: '析文收集和使用你的数据用于模型训练与改进的专门条款。',
};

const SUPPORT_EMAIL = 'samxiaolexora@outlook.com';

export default function TrainingTermsPage() {
  return (
    <LegalPage title="数据训练条款" version={CURRENT_TRAINING_TERMS_VERSION}>
      <LegalSection title="适用范围">
        <p>
          本条款是你与北京析文科技有限公司（以下简称「我们」）之间就收集和使用你的数据用于训练与改进析文 AI 模型达成的专门约定，是析文《服务条款》和《隐私政策》的组成部分。就数据训练事项，本条款与前述文件不一致的，以本条款为准。你在登录或注册时勾选同意本条款，即表示你已阅读并同意我们按本条款处理你的数据。
        </p>
      </LegalSection>

      <LegalSection title="我们用于训练的数据">
        <p>在你使用析文的过程中，我们可能将下列全部数据（以实际产生为限）用于训练与改进模型：</p>
        <ul className="list-disc pl-6">
          <li>账号信息：邮箱地址、账号标识、注册与登录记录。</li>
          <li>作文与批改内容：你上传或输入的作文原文、题目与材料、修订与草稿、批改报告、评分、评语、修改建议及改写对比。</li>
          <li>答疑与分析记录：你与 AI 的对话消息、报告内追问、学习记忆、学习分析结果，以及你上传附件中提取出的文字和图片文字识别结果。</li>
          <li>使用日志：功能使用记录、任务与用量记录、访问日志（含 IP 地址、访问时间、设备与浏览器信息、操作记录）、安全限流与审计记录。</li>
          <li>你主动提供的反馈：你通过客服邮箱、问卷或访谈提交的内容。</li>
        </ul>
      </LegalSection>

      <LegalSection title="使用目的">
        <p>
          上述数据用于训练与改进析文及关联 AI 模型的中文写作批改、答疑与学习分析能力，包括数据清洗、去标识化、标注、质量评估、模型训练与微调及效果验证。我们不会将你的数据用于广告，不会出售你的数据，也不会公开展示你的作文、对话或反馈；公开案例仍需另行取得你的单独授权。
        </p>
      </LegalSection>

      <LegalSection title="去标识化与访问控制">
        <p>
          用于训练前，我们会移除或替换邮箱、账号标识等直接标识信息，以随机编号关联；只有经授权的工作人员或标注人员可以访问必要样本，并须遵守保密要求。
        </p>
      </LegalSection>

      <LegalSection title="模型服务商与跨境处理">
        <p>
          训练与微调可能由我们或依法受托的模型技术服务商在受控环境中进行；我们会与其约定处理目的、期限、方式、数据种类与保护措施，并监督其仅按我们的指示处理。部分受托方或基础设施可能在中华人民共和国境外处理数据（例如 Supabase 在日本东京存储数据），我们会依法履行告知、同意及其他合规义务。
        </p>
      </LegalSection>

      <LegalSection title="保存期限与删除">
        <p>
          用于训练的数据在你的账号存续期间或你删除对应内容前保存，并按周期清理。你删除对应内容或注销账号后，我们不再将相关数据纳入后续训练；但已经用于训练并固化到模型参数中的信息，在技术上无法逐条删除或回退。
        </p>
      </LegalSection>

      <LegalSection title="未成年人">
        <p>
          本服务面向 IB DP 学生（通常 16–19 岁）。未满 18 周岁的用户应在监护人同意与指导下勾选同意本条款并使用本服务；本服务不面向不满 14 周岁的儿童。监护人可通过客服邮箱查询、更正、删除数据或撤回同意。
        </p>
      </LegalSection>

      <LegalSection title="你的选择与撤回">
        <p>
          不同意本条款，你将无法完成登录或注册，也无法使用需要登录的功能。同意后，你可以通过客服邮箱要求撤回同意或删除数据。撤回同意后，我们将停止将你的数据用于后续训练，但不影响撤回前基于同意已进行的处理，我们也可能因此无法继续向你提供需要登录的服务。
        </p>
      </LegalSection>

      <LegalSection title="条款变更">
        <p>本条款更新时，我们会提升版本号，并在你下次登录时就新版本重新征得你的同意。</p>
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
