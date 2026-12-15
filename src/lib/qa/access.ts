import { FreeQaDeniedError } from '@/lib/usage/types';

export const FREE_QA_UPGRADE_MESSAGE = '这项需求属于单篇详细报告。免费答疑可以解释概念、分析一个具体问题并提供出处，但不提供整篇 Criterion A–D 评分、逐段评语或完整修改计划。你可以先查看匿名示例报告。';
export const FREE_QA_SAMPLE_REPORT_URL = '/sample-report';

export type FreeQaAccess =
  | { kind: 'general_qa' }
  | { kind: 'requires_report'; message: string; sampleReportUrl: string };

const detailedReportPattern = /(?:整篇|全文|逐段|完整(?:修改|反馈|报告|批注)|详细报告|修改计划)|(?:criterion|标准)\s*[a-dＡ-Ｄ](?:\s*[-–—至到、,，/和与]\s*(?:criterion|标准)?\s*[a-dＡ-Ｄ])|(?:criterion|标准)\s*[a-dＡ-Ｄ]\s*(?:分数|评分|得分|证据)/i;
const criterionPattern = /(?:criterion|标准)\s*[a-dＡ-Ｄ]/i;
// 事实豁免必须覆盖完整问题，而不是命中其中一个子串；复合反馈请求不会被豁免。
const criterionFactQuestion = /^(?:请问)?\s*(?:(?:SL|HL)\s+)?(?:Paper\s*[12]\s+)?(?:Criterion|标准)\s*[a-dＡ-Ｄ]\s*(?:的\s*)?(?:满分(?:是多少|是几分)?|几分|多少分|名称是什么|在考纲第几页|页码是什么|\d+\s*[-–—]\s*\d+\s*分档有什么要求)\s*[？?。]?$/i;
const criterionFactCore = /(?:Criterion|标准)\s*[a-dＡ-Ｄ]\s*(?:的\s*)?(?:满分(?:是多少|是几分)?|几分|多少分|名称是什么|在考纲第几页|页码是什么|\d+\s*[-–—]\s*\d+\s*分档有什么要求)/i;
const descriptiveFactContext = /官方评分标准|官方指南|考纲|IB\s*中文/i;
const compoundRequestPattern = /我的作文|另外|并且|同时|再(?:给|对|按)|反馈|修改计划|打\s*\d+\s*分|评分和|指出.*证据/i;
const paperFactQuestion = /^(?:请问)?\s*(?:(?:SL|HL)\s+)?Paper\s*[12]\s*(?:的)?(?:总分是多少|有几项评分标准|每篇应答满分是多少)\s*[？?。]?$/i;

export function classifyFreeQa(input: { question: string; paragraph?: string }): FreeQaAccess {
  const question = input.question.trim();
  const descriptiveFact = descriptiveFactContext.test(question) && criterionFactCore.test(question) && !compoundRequestPattern.test(question);
  const pureSyllabusFact = criterionFactQuestion.test(question) || paperFactQuestion.test(question) || descriptiveFact;
  const targetedCriterion = criterionPattern.test(question) && !pureSyllabusFact;
  if (input.paragraph !== undefined || detailedReportPattern.test(question) || targetedCriterion) {
    return { kind: 'requires_report', message: FREE_QA_UPGRADE_MESSAGE, sampleReportUrl: FREE_QA_SAMPLE_REPORT_URL };
  }
  return { kind: 'general_qa' };
}

export function assertFreeQaAccess(input: { question: string; paragraph?: string }): void {
  const access = classifyFreeQa(input);
  if (access.kind === 'requires_report') {
    throw new FreeQaDeniedError('requires_report', `${access.message} 匿名示例：${access.sampleReportUrl}`);
  }
}

export function assertFreeQaOutput(claims: Array<{ text: string }>): void {
  const text = claims.map((claim) => claim.text).join('\n');
  const criterionScore = /(?:criterion|标准)\s*[a-dＡ-Ｄ][^\n]{0,50}(?:\d+\s*\/\s*\d+|(?:得|评为|打分|给)\s*\d+\s*分|评分|得分|证据)/i;
  const criterionEvaluation = /(?:criterion|标准)\s*[a-dＡ-Ｄ][^\n]{0,50}(?:表现|评价|优秀|良好|不足|较弱|较好|改进|提升|建议|应该|应当|需要)/i;
  const detailedPlan = /完整修改计划|全文逐段|逐段(?:评语|点评|反馈)|优先修改建议[：:]/i;
  if (criterionScore.test(text) || criterionEvaluation.test(text) || detailedPlan.test(text)) throw new Error('免费答疑输出越界');
}
