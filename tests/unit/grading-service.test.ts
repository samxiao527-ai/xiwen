import { describe, expect, it } from 'vitest';
import { buildGradingReport, type GradingDependencies } from '@/lib/grading/service';
import { verifyEssayEvidence } from '@/lib/grading/evidence';
import { getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import type { KnowledgeChunk } from '@/lib/knowledge/types';

const aiReport = {
  responses: [{
    responseIndex: 0,
    criteria: ['A', 'B', 'C', 'D'].map((criterion) => ({
      criterion, score: 4, reason: '理解准确且分析较深入。', strengths: ['证据选择恰当'],
      citationIds: [`rubric-2021-paper1-${criterion}`], essayEvidence: { paragraph: 1, excerpt: '分析正文' },
    })),
  }],
  suggestions: [], nextTime: '继续检查每段是否回答了意义建构。',
};

const input = {
  userId: 'user-1', course: 'language_literature' as const, level: 'SL' as const, assessmentType: 'paper1' as const,
  responses: [{ sourceText: '广告原文'.repeat(20), guidingQuestion: '视觉元素如何建构意义？', content: '分析正文'.repeat(30) }],
};

const dependencies: GradingDependencies = {
  generate: async () => aiReport,
  retrieve: async () => ({ knowledge: [], samples: [] }),
};

describe('固定批改管线', () => {
  it('重算总分并把合法 rubric id 转成安全引用', async () => {
    const report = await buildGradingReport(input, dependencies);
    expect(report.totalScore).toBe(16);
    expect(report.maxScore).toBe(20);
    expect(report.responses[0].criteria).toHaveLength(4);
    expect(report.responses[0].criteria[0].citations[0].kind).toBe('official_rubric');
  });

  it('伪造 Criterion 引用让整份报告失败', async () => {
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].citationIds = ['rubric-2021-paper1-B'];
    await expect(buildGradingReport(input, { ...dependencies, generate: async () => invalid })).rejects.toThrow('引用');
  });

  it('任何字段出现超过 25 字范文原文都失败', async () => {
    const sample: KnowledgeChunk = {
      id: 'sample-1', sourceId: 'book', text: '这是一段不能被模型复制到任何报告字段中的授权范文原文内容', pageStart: 88,
      pageEnd: 88, chapter: '范文', tags: [], kind: 'sample', active: true,
    };
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].reason = sample.text;
    await expect(buildGradingReport(input, { generate: async () => invalid, retrieve: async () => ({ knowledge: [], samples: [sample] }) })).rejects.toThrow('范文原文');
  });

  it('HL 两篇分别满分 20，服务端合计 40', async () => {
    const second = { ...aiReport.responses[0], responseIndex: 1 };
    const hlInput = { ...input, level: 'HL' as const, responses: [input.responses[0], { ...input.responses[0], guidingQuestion: '语言选择如何建构意义？' }] };
    const report = await buildGradingReport(hlInput, { ...dependencies, generate: async () => ({ ...aiReport, responses: [aiReport.responses[0], second] }) });
    expect(report.totalScore).toBe(32);
    expect(report.maxScore).toBe(40);
    expect(getLockedRubricChunks('paper1')).toHaveLength(4);
  });

  it('作文证据未逐字命中正文时整份报告按失败保护处理', async () => {
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].essayEvidence = { paragraph: 1, excerpt: '正文中根本不存在的引用' };
    await expect(buildGradingReport(input, { ...dependencies, generate: async () => invalid })).rejects.toThrow('作文证据');
  });

  it('作文证据段落超出正文范围时整份报告按失败保护处理', async () => {
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].essayEvidence = { paragraph: 9, excerpt: '分析正文' };
    await expect(buildGradingReport(input, { ...dependencies, generate: async () => invalid })).rejects.toThrow('作文证据');
  });

  it('Paper 2 证据逐字校验使用所答正文且段落定位准确', async () => {
    const paper2Input = {
      userId: 'user-1', course: 'language_literature' as const, level: 'SL' as const, assessmentType: 'paper2' as const,
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'] as [string, string],
      content: '第二段才出现的独特措辞，论述需要足够长度支撑。\n\n第三段内容继续展开论述，保持段落清晰。',
    };
    const valid = structuredClone(aiReport);
    valid.responses[0].criteria.forEach((criterion) => {
      criterion.citationIds = [`rubric-2021-paper2-${criterion.criterion}`];
      criterion.essayEvidence = { paragraph: 1, excerpt: '独特措辞' };
    });
    await expect(buildGradingReport(paper2Input, { ...dependencies, generate: async () => valid })).resolves.toMatchObject({ totalScore: 16 });

    const wrongParagraph = structuredClone(aiReport);
    wrongParagraph.responses[0].criteria.forEach((criterion) => {
      criterion.citationIds = [`rubric-2021-paper2-${criterion.criterion}`];
      criterion.essayEvidence = { paragraph: 2, excerpt: '独特措辞' };
    });
    await expect(buildGradingReport(paper2Input, { ...dependencies, generate: async () => wrongParagraph })).rejects.toThrow('作文证据');
  });
});

describe('作文证据逐字校验', () => {
  it('摘录逐字存在于指定段落才合法，首尾与连续空白差异不影响', () => {
    const content = '第一段包含关键措辞，论述展开。\n\n第二段继续分析，另有一番论证。';
    expect(verifyEssayEvidence(content, { paragraph: 1, excerpt: '关键措辞' })).toBe(true);
    expect(verifyEssayEvidence(content, { paragraph: 1, excerpt: '  关键措辞  ' })).toBe(true);
    expect(verifyEssayEvidence(content, { paragraph: 1, excerpt: '关键 措辞' })).toBe(false);
    expect(verifyEssayEvidence(content, { paragraph: 1, excerpt: '另一番论证' })).toBe(false);
  });

  it('段落号必须在正文范围内，空行不计入段落', () => {
    const content = '只有一段正文';
    expect(verifyEssayEvidence(content, { paragraph: 0, excerpt: '一段正文' })).toBe(false);
    expect(verifyEssayEvidence(content, { paragraph: 2, excerpt: '一段正文' })).toBe(false);
    expect(verifyEssayEvidence(content, { paragraph: 1, excerpt: '  ' })).toBe(false);
  });
});
