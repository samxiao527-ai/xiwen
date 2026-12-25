import type { Metadata } from 'next';
import { LegalPage, LegalSection } from '@/components/legal-page';

export const metadata: Metadata = {
  title: '隐私政策',
  description: '析文如何收集、使用、保存与删除你的数据。',
};

const SUPPORT_EMAIL = 'samxiaolexora@outlook.com';

const DATA_FLOWS: Array<{ data: string; purpose: string; retention: string }> = [
  { data: '账号信息（邮箱地址）', purpose: '创建账号、完成邮箱验证与密码登录', retention: '账号存续期间；注销账号后删除' },
  { data: '作文与修订（含草稿）', purpose: '生成 AI 批改报告、逐段反馈与改写对比', retention: '你删除对应作文或注销账号前保留' },
  { data: '报告', purpose: '展示评分、评语与出处，支持报告内追问', retention: '你删除对应作文或注销账号前保留' },
  { data: '历史订单记录（如有）', purpose: '账号数据导出时提供历史订单的项目、金额、币种、状态、渠道与时间；不用于当前机构试点权限判定', retention: '账号存续期间；注销账号后删除' },
  { data: '对话与消息', purpose: '免费答疑与报告追问的上下文；免费答疑每日限 5 次', retention: '你删除或注销账号前保留' },
  { data: '上传附件的提取文字', purpose: '识别题目与原文以提供反馈；原始文件不作留存，仅保存提取出的文字', retention: '你删除或注销账号前保留' },
  { data: '学习记忆', purpose: '让反馈贴合你的写作特点；可随时在账户菜单单独清除', retention: '你清除或注销账号前保留' },
  { data: '任务与用量记录', purpose: '批改与分析任务的执行、幂等与失败恢复；免费配额与成本核算', retention: '注销账号前保留' },
  { data: '同意记录', purpose: '保存你同意的条款版本与同意时间', retention: '注销账号后删除' },
  { data: '访问日志与 IP 地址', purpose: '安全限流与滥用防护', retention: '限流计数按时间窗口滚动参与判定；历史记录仅用于安全审计，不用于其他用途' },
];

export default function PrivacyPage() {
  return (
    <LegalPage title="隐私政策">
      <LegalSection title="我们收集的数据与用途">
        <p>以下清单与当前实现一一对应；任何一项数据处理发生变化时，本页会同步更新并重新征得你的同意。</p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-neutral-200 px-3 py-2 font-semibold">数据</th>
                <th className="border border-neutral-200 px-3 py-2 font-semibold">实际用途</th>
                <th className="border border-neutral-200 px-3 py-2 font-semibold">保存期限</th>
              </tr>
            </thead>
            <tbody>
              {DATA_FLOWS.map((row) => (
                <tr key={row.data}>
                  <td className="border border-neutral-200 px-3 py-2 align-top font-medium">{row.data}</td>
                  <td className="border border-neutral-200 px-3 py-2 align-top">{row.purpose}</td>
                  <td className="border border-neutral-200 px-3 py-2 align-top">{row.retention}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LegalSection>

      <LegalSection title="机构试点账号与权限">
        <p>机构试点账号的详细报告权限由机构开通，系统使用账号信息核验权限。免费答疑沿用每日配额；撤销详细报告生成权限不会删除历史学习记录，作文、报告、对话和导出数据仍按上表规则保存，直至你删除对应内容或注销账号。</p>
      </LegalSection>

      <LegalSection title="数据处理供应商">
        <p>为提供上述功能，以下供应商会按最小必要原则接触相应数据：</p>
        <ul className="list-disc pl-6">
          <li>Supabase：数据库、认证与文件提取文字存储，服务器位于日本东京。</li>
          <li>DeepSeek：作文、对话与上传图片内容用于 AI 批改、答疑、意图识别与图片文字识别（OCR）。</li>
          <li>硅基流动（SiliconFlow）：答疑问题文本用于知识库检索的向量计算。</li>
          <li>Vercel：应用托管与页面访问日志。</li>
          <li>注册验证与密码恢复邮件由 Supabase Auth 发送。</li>
        </ul>
        <p>我们不会默认把你的作文用于模型训练；公开案例必须经你单独匿名化授权。</p>
      </LegalSection>

      <LegalSection title="你的权利与删除渠道">
        <ul className="list-disc pl-6">
          <li>在作文列表中删除单篇作文及其报告。</li>
          <li>在账户菜单中清除学习档案、学习记忆。</li>
          <li>在账户菜单中导出你的账号邮箱、作文与改写记录、报告，以及历史订单记录（如有）；导出文件不包含免费答疑或报告追问的对话与消息。</li>
          <li>
            <a className="underline underline-offset-4" href="#account-deletion">注销账号</a>
            ：在账户菜单中二次确认后注销；注销将删除作文、版本、报告、对话、附件、学习记忆与草稿，并解除账号与机构试点权限的关联。
          </li>
          <li>通过客服邮箱行使查询、更正、删除与撤回同意的权利。</li>
        </ul>
      </LegalSection>

      <LegalSection title="AI 生成内容与局限">
        <p>报告与答疑内容由 AI 生成并在页面中明确标识。AI 可能出错：评分、评语与建议仅供参考，不能替代教师的最终评价。本服务不代写，也不会承诺提分。</p>
      </LegalSection>

      <LegalSection title="未成年人保护">
        <p>本服务面向 IB DP 学生（通常 16–19 岁）。未满 18 岁的学生应在监护人同意与指导下使用；监护人可通过客服邮箱查询、更正或删除其监护对象的数据。</p>
      </LegalSection>

      <LegalSection title="条款变更">
        <p>本政策更新时会提升版本号，并在你下次使用前就变更内容重新征得同意。</p>
      </LegalSection>

      <LegalSection title="联系我们">
        <p>
          客服与数据权利请求：
          <a className="underline underline-offset-4" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
      </LegalSection>
    </LegalPage>
  );
}
