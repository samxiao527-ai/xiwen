import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import type { Citation } from '@/lib/knowledge/types';

// 未登录也可查看的样例报告：虚构作文与演示用出处，
// 用于在登录前展示「每个分数都有出处、修改有方向」的实际效果。
function demoCitation(chunkId: string, title: string, pageStart: number, pageEnd: number, excerpt: string): Citation {
  return { chunkId, sourceId: `sample-${chunkId}`, title, pageStart, pageEnd, excerpt, kind: 'official_rubric' };
}

export const SAMPLE_REPORT_TITLE = '样例 · Paper 1 文本分析（虚构作文）';

export const sampleGradingInput: GradingInput = {
  course: 'language_literature',
  level: 'SL',
  assessmentType: 'paper1',
  responses: [{
    sourceText: '多年后，叙述者重返江边旧居。褪色的门牌、改道的河流与记忆中的街道彼此错位，他不得不重新理解“归乡”的意义。',
    guidingQuestion: '作者如何通过意象与叙述视角表现归乡经验？',
    content: `本文认为，作者借水的意象与今昔对比呈现归乡者的陌生感，并通过叙述视角的变化，让个人记忆逐渐让位于对自我认识的追问。

叙述者在此刻意识到，所谓归乡不过是一场自我投射。文章开头从旧居门牌写起，先确认空间的熟悉，再引出记忆中的偏差，为后文的认识转变作准备。

作者用了大量水的意象，还有今昔对比。这个隐喻用的很好，很有暗喻的效果。河流既指向时间流逝，也让叙述者意识到眼前之地已无法还原过去，但这一段还可以更细致地解释具体细节。

由此可见，水的意象再次证明了作者对时间的敏感。若能进一步转向叙述者如何重新评价自我，这一层论证会更明确地回应引导题。

结尾处，叙述者不再寻找完全一致的旧居，而是承认记忆与现实之间的距离。文章由此完成从地点回归向自我认识深化的转变。`,
  }],
};

export const sampleReport: GradingReport = {
  userId: 'sample',
  assessmentType: 'paper1',
  level: 'SL',
  totalScore: 14,
  maxScore: 20,
  responses: [
    {
      responseIndex: 0,
      score: 14,
      maxScore: 20,
      criteria: [
        {
          criterion: 'A',
          score: 4,
          maxScore: 5,
          reason: '对原文主旨与作者态度的理解准确，能指出叙述视角的转换；对次要人物作用的解读略有过度引申。',
          strengths: ['准确把握叙述者情感变化', '能联系标题与结尾呼应'],
          citations: [
            demoCitation('demo-a1', '官方评分标准 · Paper 1 标准 A', 12, 12, '高分应答须展现对文本内容与作者意图的透彻理解。'),
          ],
          sourceEvidence: { paragraph: 1, excerpt: '他不得不重新理解“归乡”的意义。' },
          essayEvidence: { paragraph: 2, excerpt: '叙述者在此刻意识到，所谓归乡不过是一场自我投射。' },
        },
        {
          criterion: 'B',
          score: 3,
          maxScore: 5,
          reason: '能识别意象与对比手法，但分析停留在「用了什么」，对「为什么有效」的阐释不足；对修辞效果的评价缺少文本细节支撑。',
          strengths: ['意象归纳完整'],
          citations: [
            demoCitation('demo-b1', '官方评分标准 · Paper 1 标准 B', 13, 14, '须分析作者手法的选择如何服务于意义与效果的建构。'),
          ],
          sourceEvidence: { paragraph: 1, excerpt: '褪色的门牌、改道的河流与记忆中的街道彼此错位' },
          essayEvidence: { paragraph: 3, excerpt: '作者用了大量水的意象，还有今昔对比。' },
        },
        {
          criterion: 'C',
          score: 4,
          maxScore: 5,
          reason: '结构清晰，段落之间有过渡意识；但第三段论点重复第二段，削弱整体推进。',
          strengths: ['开头明确回应引导题'],
          citations: [
            demoCitation('demo-c1', '官方评分标准 · Paper 1 标准 C', 15, 15, '应答须组织连贯，观点发展有序。'),
          ],
          sourceEvidence: { paragraph: 1, excerpt: '多年后，叙述者重返江边旧居。' },
          essayEvidence: { paragraph: 4, excerpt: '由此可见，水的意象再次证明了作者对时间的敏感。' },
        },
        {
          criterion: 'D',
          score: 3,
          maxScore: 5,
          reason: '语言总体清晰准确，偶有用词重复与术语误用（如把「隐喻」写作「暗喻手法」混用），正式语域基本稳定。',
          strengths: [],
          citations: [
            demoCitation('demo-d1', '官方评分标准 · Paper 1 标准 D', 16, 16, '语言须清晰、准确，语域恰当。'),
          ],
          sourceEvidence: { paragraph: 1, excerpt: '改道的河流' },
          essayEvidence: { paragraph: 3, excerpt: '这个隐喻用的很好，很有暗喻的效果。' },
        },
      ],
    },
  ],
  suggestions: [
    {
      responseIndex: 0, paragraph: 3, problem: '手法分析停留在罗列层面',
      action: '挑一个意象写透：先引原文细节，再解释它如何改变读者对叙述者的判断，最后扣回引导题。',
      sourceEvidence: { paragraph: 1, excerpt: '改道的河流' },
      essayEvidence: { paragraph: 3, excerpt: '作者用了大量水的意象，还有今昔对比。' },
    },
    {
      responseIndex: 0, paragraph: 4, problem: '第三、四段论点重复',
      action: '把第四段改为推进段：引入一个新角度（如叙述视角），而不是重申意象结论。',
      sourceEvidence: { paragraph: 1, excerpt: '他不得不重新理解“归乡”的意义。' },
      essayEvidence: { paragraph: 4, excerpt: '由此可见，水的意象再次证明了作者对时间的敏感。' },
    },
    {
      responseIndex: 0, paragraph: 3, problem: '术语混用',
      action: '统一使用「隐喻」，并在首次出现时给出最小定义。',
      sourceEvidence: { paragraph: 1, excerpt: '褪色的门牌' },
      essayEvidence: { paragraph: 3, excerpt: '这个隐喻用的很好，很有暗喻的效果。' },
    },
  ],
  nextTime: '先写「手法—效果—意义」三步框架，再填文本细节；每一段只承担一个新论点。',
};
