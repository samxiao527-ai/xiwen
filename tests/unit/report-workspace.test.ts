import { describe, expect, it } from 'vitest';
import type { CriterionReport, GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport } from '@/lib/sample-report';
import { buildWorkspaceResponse, getResponseContent } from '@/lib/grading/report-workspace';

function criterion(code: string, paragraph: number, excerpt: string): CriterionReport {
  return {
    criterion: code as CriterionReport['criterion'],
    score: 3,
    maxScore: 5,
    reason: `标准 ${code} 的评分理由`,
    strengths: [],
    citations: [],
    essayEvidence: { paragraph, excerpt },
  };
}

function response(responseIndex: number, excerpts: string[] = ['甲一', '甲二', '甲三', '甲四']): GradingReport['responses'][number] {
  return {
    responseIndex,
    score: 12,
    maxScore: 20,
    criteria: ['A', 'B', 'C', 'D'].map((code, index) => criterion(code, index + 1, excerpts[index])),
  };
}

const paper1SlInput: GradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper1',
  responses: [{ sourceText: '被分析原文内容足够长。', guidingQuestion: '作者如何建构意义？', content: '甲一\n\n甲二\n甲三\n甲四' }],
};

const paper1HlInput: GradingInput = {
  course: 'language_literature', level: 'HL', assessmentType: 'paper1',
  responses: [
    { sourceText: '第一篇被分析原文内容足够长。', guidingQuestion: '第一篇引导题是什么？', content: '甲一\n甲二\n甲三\n甲四' },
    { sourceText: '第二篇被分析原文内容足够长。', guidingQuestion: '第二篇引导题是什么？', content: '乙一\n乙二\n乙三\n乙四' },
  ],
};

const paper2Input: GradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较一\n比较二',
};

const report: GradingReport = {
  userId: 'student', assessmentType: 'paper1', level: 'HL', totalScore: 24, maxScore: 40,
  responses: [response(0), response(1, ['乙一', '乙二', '乙三', '乙四'])],
  suggestions: [
    { responseIndex: 1, paragraph: 2, problem: '乙首要问题', action: '乙首要改法' },
    { responseIndex: 0, paragraph: 3, problem: '甲首要问题', action: '甲首要改法' },
    { responseIndex: 0, paragraph: 1, problem: '甲次要问题', action: '甲次要改法' },
  ],
  nextTime: '先确认每段只推进一个论点。',
};

describe('作文应答正文提取', () => {
  it('Paper 1 SL 只映射唯一应答', () => {
    expect(getResponseContent(paper1SlInput, 0)).toBe('甲一\n\n甲二\n甲三\n甲四');
    expect(getResponseContent(paper1SlInput, 1)).toBeNull();
  });

  it('Paper 1 HL 分别映射两篇应答', () => {
    expect(getResponseContent(paper1HlInput, 0)).toBe('甲一\n甲二\n甲三\n甲四');
    expect(getResponseContent(paper1HlInput, 1)).toBe('乙一\n乙二\n乙三\n乙四');
  });

  it('Paper 2 只映射共同正文，空输入安全降级', () => {
    expect(getResponseContent(paper2Input, 0)).toBe('比较一\n比较二');
    expect(getResponseContent(paper2Input, 1)).toBeNull();
    expect(getResponseContent(null, 0)).toBeNull();
  });
});

describe('报告工作区锚点', () => {
  it('生成含应答、类型、维度与原始索引的稳定唯一标识', () => {
    const first = buildWorkspaceResponse(report, paper1HlInput, 0);
    const second = buildWorkspaceResponse(report, paper1HlInput, 1);
    expect(first.evidence[0].id).toBe('evidence:0:A:0');
    expect(first.suggestions.map((item) => item.id)).toEqual(['suggestion:0:1', 'suggestion:0:2']);
    expect(first.suggestions.map((item) => item.displayIndex)).toEqual([0, 1]);
    expect(second.suggestions.map((item) => item.id)).toEqual(['suggestion:1:0']);
    expect(second.suggestions.map((item) => item.displayIndex)).toEqual([0]);
    const ids = [...first.evidence, ...first.suggestions, ...second.evidence, ...second.suggestions].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(buildWorkspaceResponse(report, paper1HlInput, 0)).toEqual(first);
  });

  it('批注按正文段号排列，同段标记按维度与建议原顺序排列', () => {
    const reordered = response(0, ['第三段', '第一段', '第二段', '第一段']);
    reordered.criteria[0].essayEvidence.paragraph = 3;
    reordered.criteria[1].essayEvidence.paragraph = 1;
    reordered.criteria[2].essayEvidence.paragraph = 2;
    reordered.criteria[3].essayEvidence.paragraph = 1;
    const model = buildWorkspaceResponse({ ...report, responses: [reordered] }, paper1HlInput, 0);
    expect(model.evidence.map((item) => item.criterion.criterion)).toEqual(['B', 'D', 'C', 'A']);
    expect(model.paragraphs[0].anchors.map((item) => item.id)).toEqual([
      'evidence:0:B:1', 'evidence:0:D:3', 'suggestion:0:2',
    ]);
    expect(model.paragraphs[2].anchors.map((item) => item.id)).toEqual([
      'evidence:0:A:0', 'suggestion:0:1',
    ]);
  });

  it('重复证据总是定位第一处且不丢失任何锚点', () => {
    const duplicateInput: GradingInput = {
      ...paper1SlInput,
      responses: [{ ...paper1SlInput.responses[0], content: '重复。中段。重复。' }],
    };
    const duplicated = response(0, ['重复。', '重复。', '中段', '缺失']);
    duplicated.criteria.forEach((item) => { item.essayEvidence.paragraph = 1; });
    const model = buildWorkspaceResponse({ ...report, responses: [duplicated], suggestions: [] }, duplicateInput, 0);
    expect(model.evidence[0].target).toEqual({ paragraph: 1, start: 0, end: 3 });
    expect(model.evidence[1].target).toEqual({ paragraph: 1, start: 0, end: 3 });
    expect(model.paragraphs[0].text).toBe('重复。中段。重复。');
    expect(model.paragraphs[0].anchors).toHaveLength(4);
  });

  it('原句失配只退化段落，段号越界则不可定位', () => {
    const mismatched = response(0, ['甲 一', '甲二', '甲三', '甲四']);
    mismatched.criteria[1].essayEvidence.paragraph = 99;
    const model = buildWorkspaceResponse({ ...report, responses: [mismatched] }, paper1HlInput, 0);
    expect(model.evidence[0].target).toEqual({ paragraph: 1, start: null, end: null });
    expect(model.evidence.find((item) => item.criterion.criterion === 'B')?.target).toBeNull();
    expect(model.paragraphs).toHaveLength(4);
    expect(model.paragraphs[0].anchors.map((item) => item.id)).toContain('evidence:0:A:0');
    expect(model.paragraphs.flatMap((item) => item.anchors).map((item) => item.id)).not.toContain('evidence:0:B:1');
    expect(model.evidence).toHaveLength(4);
  });

  it('原文缺失仍保留反馈、真实计数与当前应答首条建议', () => {
    const model = buildWorkspaceResponse(report, null, 0);
    expect(model.paragraphs).toEqual([]);
    expect(model.evidence).toHaveLength(4);
    expect(model.suggestions.map((item) => item.suggestion.problem)).toEqual(['甲首要问题', '甲次要问题']);
    expect(model.suggestions[0].suggestion.action).toBe('甲首要改法');
    expect(model.evidence.every((item) => item.target === null)).toBe(true);
  });

  it('公开样例的每条证据都在声明段落逐字精确命中', () => {
    for (const current of sampleReport.responses) {
      const model = buildWorkspaceResponse(sampleReport, sampleGradingInput, current.responseIndex);
      for (const evidence of model.evidence) {
        expect(evidence.target?.paragraph).toBe(evidence.criterion.essayEvidence.paragraph);
        expect(evidence.target?.start).toEqual(expect.any(Number));
        const paragraph = model.paragraphs[evidence.criterion.essayEvidence.paragraph - 1];
        expect(paragraph.text.slice(evidence.target!.start!, evidence.target!.end!)).toBe(evidence.criterion.essayEvidence.excerpt);
        expect(evidence.sourceTarget?.paragraph).toBe(evidence.criterion.sourceEvidence?.paragraph);
        expect(evidence.sourceTarget?.start).toEqual(expect.any(Number));
        const sourceParagraph = model.sourceParagraphs[evidence.criterion.sourceEvidence!.paragraph - 1];
        expect(sourceParagraph.text.slice(evidence.sourceTarget!.start!, evidence.sourceTarget!.end!)).toBe(evidence.criterion.sourceEvidence!.excerpt);
      }
      expect(model.suggestions.every((item) => item.target?.start !== null && item.sourceTarget?.start !== null)).toBe(true);
    }
  });

  it('Paper 1 标准与建议分别生成被分析原文和学生稿的逐字锚点', () => {
    const dualReport = structuredClone(report);
    dualReport.responses[0].criteria.forEach((item, index) => {
      item.sourceEvidence = { paragraph: 1, excerpt: ['第一篇', '被分析原文', '内容', '足够长。'][index] };
    });
    dualReport.suggestions = [{
      responseIndex: 0,
      paragraph: 1,
      problem: '双文本建议',
      action: '同时核对两处文本',
      sourceEvidence: { paragraph: 1, excerpt: '被分析原文' },
      essayEvidence: { paragraph: 1, excerpt: '甲一' },
    }];

    const model = buildWorkspaceResponse(dualReport, paper1HlInput, 0);
    expect(model.sourceParagraphs.map((item) => item.text)).toEqual(['第一篇被分析原文内容足够长。']);
    expect(model.evidence[0].sourceTarget).toEqual({ paragraph: 1, start: 0, end: 3 });
    expect(model.suggestions[0].target).toEqual({ paragraph: 1, start: 0, end: 2 });
    expect(model.suggestions[0].sourceTarget).toEqual({ paragraph: 1, start: 3, end: 8 });
    expect(model.sourceParagraphs[0].anchors.map((item) => item.id)).toContain('suggestion:0:0');
  });

  it('原文引证失配仅退化到当前应答段落，越界或旧报告缺失时不伪造锚点', () => {
    const dualReport = structuredClone(report);
    dualReport.responses = [response(0)];
    dualReport.responses[0].criteria.forEach((item) => {
      item.sourceEvidence = { paragraph: 1, excerpt: '不存在的原文' };
    });
    dualReport.responses[0].criteria[1].sourceEvidence!.paragraph = 99;

    const degraded = buildWorkspaceResponse(dualReport, paper1HlInput, 0);
    expect(degraded.evidence[0].sourceTarget).toEqual({ paragraph: 1, start: null, end: null });
    expect(degraded.evidence[1].sourceTarget).toBeNull();
    expect(degraded.sourceParagraphs[0].anchors.map((item) => item.id)).toContain('evidence:0:A:0');
    expect(degraded.sourceParagraphs[0].anchors.map((item) => item.id)).not.toContain('evidence:0:B:1');

    const legacy = buildWorkspaceResponse(report, paper1HlInput, 0);
    expect(legacy.sourceParagraphs).toHaveLength(1);
    expect(legacy.evidence.every((item) => item.sourceTarget === null)).toBe(true);
    expect(legacy.suggestions.every((item) => item.sourceTarget === null)).toBe(true);
    expect(legacy.suggestions.every((item) => item.target !== null)).toBe(true);
  });

  it('Paper 1 HL 原文定位只使用当前 responseIndex，不借用另一篇文本', () => {
    const dualReport = structuredClone(report);
    dualReport.responses.forEach((current) => current.criteria.forEach((item) => {
      item.sourceEvidence = { paragraph: 1, excerpt: '第一篇' };
    }));
    const second = buildWorkspaceResponse(dualReport, paper1HlInput, 1);
    expect(second.sourceParagraphs[0].text).toBe('第二篇被分析原文内容足够长。');
    expect(second.evidence.every((item) => item.sourceTarget?.start === null)).toBe(true);
    expect(second.evidence.every((item) => item.sourceTarget?.paragraph === 1)).toBe(true);
    expect(second.sourceParagraphs[0].anchors).toHaveLength(4);
  });
});
