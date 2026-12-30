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
          improvement: '下一步选一处叙述视角的具体转换（例如从回忆切回眼前的旧居），说明这一视角如何影响读者对叙述者的判断，避免只停留在“自我认识”的结论。',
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
          improvement: '把“手法—效果—意义”写成一条完整的推理链：先指出作者选了什么意象，再解释它让读者产生什么感受，最后回扣引导题中的归乡经验。',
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
          improvement: '第四段不要再重复“水的意象”，可改用叙述视角或结尾的转折来推进论点；每段开头用一句话点明本段的新观点。',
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
          improvement: '统一使用“隐喻”，删去“很有暗喻的效果”这类空泛评价；把评价换成对具体词句的分析，例如指出哪个词让读者产生了怎样的联想。',
          citations: [
            demoCitation('demo-d1', '官方评分标准 · Paper 1 标准 D', 16, 16, '语言须清晰、准确，语域恰当。'),
          ],
          sourceEvidence: { paragraph: 1, excerpt: '改道的河流' },
          essayEvidence: { paragraph: 3, excerpt: '这个隐喻用的很好，很有暗喻的效果。' },
        },
      ],
      annotations: [
        {
          paragraph: 1,
          excerpt: '本文认为，作者借水的意象与今昔对比呈现归乡者的陌生感',
          kind: 'strength',
          criterion: 'A',
          title: '开篇立论清晰',
          comment: '开头直接亮出中心论点，把“水的意象”“今昔对比”与“归乡者的陌生感”连在一起，读者一眼就知道全文要论证什么，也回应了引导题。',
          action: '保持开篇直接回应引导题的写法；后续每段都可以用一句话回扣这个中心论点。',
        },
        {
          paragraph: 2,
          excerpt: '叙述者在此刻意识到，所谓归乡不过是一场自我投射。',
          kind: 'strength',
          criterion: 'A',
          title: '能读出叙述者的自我认识',
          comment: '这一句没有停留在“叙述者想家”，而是读出他对归乡的重新理解，体现了对文本深层含义的把握，是全文理解最准确的地方之一。',
          action: '保持这种由表层情节走向人物内心的读法；如果能再指出是哪一个词或哪一个动作让你得出这个判断，论证会更有说服力。',
        },
        {
          paragraph: 2,
          excerpt: '先确认空间的熟悉，再引出记忆中的偏差，为后文的认识转变作准备。',
          kind: 'strength',
          criterion: 'C',
          title: '段落内部有推进意识',
          comment: '这一句交代了从“熟悉”到“偏差”的层次变化，说明你意识到段落不是平铺直叙，而是在为后文的认识转变蓄势。',
          action: '继续保持“先……再……为后文……”的推进思路，并让每一段都承担一个明确的新任务。',
        },
        {
          paragraph: 3,
          excerpt: '作者用了大量水的意象，还有今昔对比。',
          kind: 'issue',
          criterion: 'B',
          title: '只罗列手法，没有分析效果',
          comment: '这一句只告诉读者作者“用了什么”，没有解释水的意象怎样让读者感受到时间流逝，也没有说明今昔对比如何改变读者对叙述者的判断，属于“贴标签”式分析。',
          action: '不要只写“作者用了……”，要选一处具体词句写透：先引用细节，再解释它让读者产生什么感受，最后扣回“归乡经验”的引导题。',
        },
        {
          paragraph: 3,
          excerpt: '这个隐喻用的很好，很有暗喻的效果。',
          kind: 'issue',
          criterion: 'D',
          title: '术语混用，评价空泛',
          comment: '“隐喻”和“暗喻”被混在一起使用，概念不清；“很好”“很有……的效果”只有判断没有依据，读者看不出好在哪里，也削弱了语言的准确性。',
          action: '统一使用“隐喻”这一术语，并删去空泛的“很好”；换成对具体词句的分析，例如指出哪个词让读者联想到什么。',
        },
        {
          paragraph: 4,
          excerpt: '由此可见，水的意象再次证明了作者对时间的敏感。',
          kind: 'issue',
          criterion: 'C',
          title: '结论重复，论证没有推进',
          comment: '第四段开头又回到“水的意象”和时间敏感，这与第三段已经说过的内容重复，没有提出新的论点，导致文章后半部分推进乏力。',
          action: '把这一段改成推进段：换一个角度（例如叙述视角如何让读者重新评价叙述者），并用一句话点明本段的新观点，而不是再次总结水的意象。',
        },
        {
          paragraph: 5,
          excerpt: '结尾处，叙述者不再寻找完全一致的旧居，而是承认记忆与现实之间的距离。',
          kind: 'strength',
          criterion: 'A',
          title: '结尾能回扣主题',
          comment: '结尾抓住了“不再寻找完全一致的旧居”这一转变，把归乡主题收束到记忆与现实的差距上，与开篇的“陌生感”形成照应。',
          action: '保持首尾呼应的意识；如果能把结尾与引导题中的“归乡经验”直接挂钩，收束会更有力。',
        },
        {
          paragraph: 5,
          excerpt: '文章由此完成从地点回归向自我认识深化的转变。',
          kind: 'issue',
          criterion: 'B',
          title: '结论有判断，但缺少文本落点',
          comment: '这一句概括了文章的整体走向，但“从地点回归向自我认识深化”是抽象判断，没有指出结尾的哪个词或哪个动作支撑了这个结论，显得像套用结论。',
          action: '在抽象概括后面补一处具体文本依据：指出结尾哪一个词或哪一个动作让你看出“自我认识深化”，再说明它如何回应引导题。',
        },
      ],
    },
  ],
  overallEvaluation: '这篇 Paper 1 应答的优点是开篇立论清楚、能读出叙述者的自我认识，结尾也有回扣主题的意识，Criterion A 因此表现较好。主要短板在于手法分析偏“贴标签”：第三段只罗列“水的意象”“今昔对比”，没有解释它们如何影响读者；同时“隐喻”“暗喻”混用，评价语言空泛。结构上第三、四段论点重复，后半篇缺少推进。建议先集中解决 Criterion B：任选一处意象，按“作者选择—表达效果—读者反应—回扣引导题”的链条写透，再压缩第四段的重复内容，并把术语统一为“隐喻”。',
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
