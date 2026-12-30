import { describe, expect, it } from 'vitest';
import { buildGradingReport, collectGradingImages, type GradingDependencies } from '@/lib/grading/service';
import { verifyEssayEvidence } from '@/lib/grading/evidence';
import { getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import type { KnowledgeChunk } from '@/lib/knowledge/types';

const aiReport = {
  responses: [{
    responseIndex: 0,
    criteria: ['A', 'B', 'C', 'D'].map((criterion) => ({
      criterion, score: 4, reason: '理解准确且分析较深入。', strengths: ['证据选择恰当'],
      citationIds: [`rubric-2021-paper1-${criterion}`],
      sourceEvidence: { paragraph: 1, excerpt: '广告原文' },
      essayEvidence: { paragraph: 1, excerpt: '分析正文' },
    })),
  }],
  suggestions: [{
    responseIndex: 0, paragraph: 1, problem: '作者选择与读者反应之间的联系还不够具体。',
    action: '联系广告原文，说明该分析如何回应视觉元素建构意义的引导题。',
    sourceEvidence: { paragraph: 1, excerpt: '广告原文' },
    essayEvidence: { paragraph: 1, excerpt: '分析正文' },
  }], nextTime: '继续检查每段是否回答了意义建构。',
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
    expect(report.responses[0].criteria[0].sourceEvidence).toEqual({ paragraph: 1, excerpt: '广告原文' });
    expect(report.suggestions[0]).toMatchObject({
      sourceEvidence: { paragraph: 1, excerpt: '广告原文' },
      essayEvidence: { paragraph: 1, excerpt: '分析正文' },
    });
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

  it('作文证据段号越界但引用逐字命中正文时自动纠正段号', async () => {
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].essayEvidence = { paragraph: 9, excerpt: '分析正文' };
    const report = await buildGradingReport(input, { ...dependencies, generate: async () => invalid });
    expect(report.responses[0].criteria[0].essayEvidence.paragraph).toBe(1);
  });

  it('引用未命中时重试 prompt 带校验反馈，纠正后成功出报告', async () => {
    const prompts: string[] = [];
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].essayEvidence = { paragraph: 1, excerpt: '正文中根本不存在的引用' };
    const report = await buildGradingReport(input, {
      ...dependencies,
      generate: async (prompt: string) => {
        prompts.push(prompt);
        return prompts.length === 1 ? invalid : aiReport;
      },
    });
    expect(report.totalScore).toBe(16);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('未通过作文证据核验');
    expect(prompts[1]).toContain('正文中根本不存在的引用');
  });

  it('Paper 1 原文证据未命中时给出具体错误并带反馈重试', async () => {
    const prompts: string[] = [];
    const invalid = structuredClone(aiReport);
    invalid.responses[0].criteria[0].sourceEvidence = { paragraph: 1, excerpt: '原文没有的视觉描写' };
    await expect(buildGradingReport(input, {
      ...dependencies,
      generate: async (prompt: string) => {
        prompts.push(prompt);
        return invalid;
      },
    })).rejects.toThrow('原文证据核验失败');
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('原文没有的视觉描写');
    expect(prompts[1]).toContain('sourceEvidence.excerpt');
  });

  it('Paper 1 建议双引证未命中时进入带反馈重试', async () => {
    const prompts: string[] = [];
    const invalid = structuredClone(aiReport);
    invalid.suggestions[0].essayEvidence = { paragraph: 1, excerpt: '建议引用了不存在的作文句' };
    invalid.suggestions[0].paragraph = 1;
    const report = await buildGradingReport(input, {
      ...dependencies,
      generate: async (prompt: string) => {
        prompts.push(prompt);
        return prompts.length === 1 ? invalid : aiReport;
      },
    });
    expect(report.suggestions[0].essayEvidence.excerpt).toBe('分析正文');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('建议');
    expect(prompts[1]).toContain('建议引用了不存在的作文句');
  });

  it('真实文字命中其他段落时同步纠正 Paper 1 双引证与建议段号', async () => {
    const twoParagraphInput = {
      ...input,
      responses: [{
        sourceText: '第一段原文交代背景，保持足够的原文长度。\n\n第二段原文的独特措辞形成视觉焦点。',
        guidingQuestion: '视觉元素如何建构意义？',
        content: '第一段分析正文交代论证方向，长度足以形成完整论述。\n\n第二段分析正文的独特措辞解释读者反应。',
      }],
    };
    const misplaced = structuredClone(aiReport);
    misplaced.responses[0].criteria.forEach((criterion) => {
      criterion.sourceEvidence = { paragraph: 1, excerpt: '第二段原文的独特措辞' };
      criterion.essayEvidence = { paragraph: 1, excerpt: '第二段分析正文的独特措辞' };
    });
    misplaced.suggestions[0].sourceEvidence = { paragraph: 1, excerpt: '第二段原文的独特措辞' };
    misplaced.suggestions[0].essayEvidence = { paragraph: 1, excerpt: '第二段分析正文的独特措辞' };
    misplaced.suggestions[0].paragraph = 1;
    const report = await buildGradingReport(twoParagraphInput, { ...dependencies, generate: async () => misplaced });
    expect(report.responses[0].criteria[0].sourceEvidence?.paragraph).toBe(2);
    expect(report.responses[0].criteria[0].essayEvidence.paragraph).toBe(2);
    expect(report.suggestions[0].sourceEvidence?.paragraph).toBe(2);
    expect(report.suggestions[0].paragraph).toBe(2);
    expect(report.suggestions[0].essayEvidence?.paragraph).toBe(2);
  });

  it('HL 原文证据不能借用另一篇应答的命中文字', async () => {
    const hlInput = {
      ...input,
      level: 'HL' as const,
      responses: [input.responses[0], {
        sourceText: '社论原文'.repeat(20), guidingQuestion: '语言选择如何建构意义？', content: '比较论证'.repeat(30),
      }],
    };
    const second = structuredClone(aiReport.responses[0]);
    second.responseIndex = 1;
    second.criteria.forEach((criterion) => { criterion.essayEvidence = { paragraph: 1, excerpt: '比较论证' }; });
    await expect(buildGradingReport(hlInput, {
      ...dependencies,
      generate: async () => ({ ...aiReport, responses: [aiReport.responses[0], second] }),
    })).rejects.toThrow('原文证据核验失败');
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
    // 模型数错段号但引用逐字存在于第 1 段：自动纠正段号，不再整篇失败。
    await expect(buildGradingReport(paper2Input, { ...dependencies, generate: async () => wrongParagraph })).resolves.toMatchObject({ totalScore: 16 });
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

describe('只有原文图片直接进入批改模型', () => {
  const sourceImage = { id: '11111111-1111-4111-8111-111111111111', name: '原文.png', mimeType: 'image/png', size: 2048 };
  const essayImage = { id: '22222222-2222-4222-8222-222222222222', name: '作文.png', mimeType: 'image/png', size: 4096 };
  const imageInput = {
    userId: 'user-1', course: 'language_literature' as const, level: 'SL' as const, assessmentType: 'paper1' as const,
    responses: [{ sourceText: '', guidingQuestion: '作者如何表现归乡？', content: '分析正文'.repeat(30), sourceFile: sourceImage, contentFile: essayImage }],
  };

  it('只把原文图片交给生成模型，学生作文图片不送模型且按转写文字严格核验证据', async () => {
    let capturedPrompt = '';
    let capturedImages: Array<{ role: string; responseIndex: number; material: { name: string; mimeType: string }; bytes: Uint8Array }> = [];
    let query = '';
    const report = await buildGradingReport(imageInput, {
      retrieve: async ({ query: nextQuery }) => { query = nextQuery; return { knowledge: [], samples: [] }; },
      loadImage: async (_userId, material) => ({ bytes: Uint8Array.from([material.name.length, 7]), mimeType: 'image/png' }),
      generate: async (prompt, options = {}) => {
        capturedPrompt = prompt;
        capturedImages = options.images ?? [];
        return aiReport;
      },
    });
    expect(report.totalScore).toBe(16);
    expect(capturedImages.map((image) => image.role)).toEqual(['source']);
    expect(capturedImages.map((image) => image.responseIndex)).toEqual([0]);
    expect(capturedImages.map((image) => image.material.name)).toEqual(['原文.png']);
    expect(capturedImages[0].bytes).toEqual(Uint8Array.from(['原文.png'.length, 7]));
    expect(capturedPrompt).toContain('原文图片输入说明');
    expect(capturedPrompt).toContain('应答 1 被分析原文图片');
    expect(capturedPrompt).not.toContain('应答 1 学生作文图片');
    expect(capturedPrompt).toContain('作者如何表现归乡？');
    expect(query).toContain('作者如何表现归乡？');
  });

  it('学生作文图片存在但转写文字中没有证据时仍然核验失败', async () => {
    const bad = structuredClone(aiReport);
    bad.responses[0].criteria[0].essayEvidence = { paragraph: 1, excerpt: '图片里才有但文字里没有的句子' };
    await expect(buildGradingReport(imageInput, {
      retrieve: async () => ({ knowledge: [], samples: [] }),
      loadImage: async () => ({ bytes: Uint8Array.from([1]), mimeType: 'image/png' }),
      generate: async () => bad,
    })).rejects.toThrow('作文证据');
  });

  it('原文图片原件读不到时明确失败，不把空文本当成完整原文送去评分', async () => {
    let generated = false;
    await expect(buildGradingReport(imageInput, {
      retrieve: async () => ({ knowledge: [], samples: [] }),
      loadImage: async () => null,
      generate: async () => { generated = true; return aiReport; },
    })).rejects.toThrow('无法读取上传的图片原件');
    expect(generated).toBe(false);
  });

  it('新格式候选会保留总评、逐项提升方向与逐句批注，并把批注段号纠正到命中段落', async () => {
    const rich = structuredClone(aiReport) as typeof aiReport & {
      overallEvaluation?: string;
      responses: Array<typeof aiReport.responses[number] & {
        annotations?: Array<{ paragraph: number; excerpt: string; kind: 'strength' | 'issue'; criterion?: string; title: string; comment: string; action?: string }>;
      } & { criteria: Array<(typeof aiReport.responses[number]['criteria'][number]) & { improvement?: string }> }>;
    };
    rich.overallEvaluation = '整篇总评：论证有意识，但需要把手法与效果连成完整推理链。';
    rich.responses[0].criteria.forEach((criterion, index) => {
      criterion.improvement = `标准 ${criterion.criterion} 的提升方向 ${index + 1}。`;
    });
    rich.responses[0].annotations = [
      {
        paragraph: 1, excerpt: '分析正文', kind: 'strength', criterion: 'A',
        title: '论点的方向清楚', comment: '开篇能看出论述的中心。', action: '保持开门见山。',
      },
      {
        paragraph: 9, excerpt: '分析正文', kind: 'issue', criterion: 'B',
        title: '只下判断，没有解释', comment: '这里只给结论，没有说明为什么。', action: '补一句由文本细节到读者感受的推理。',
      },
    ];
    let capturedPrompt = '';
    const report = await buildGradingReport(input, {
      ...dependencies,
      generate: async (prompt) => { capturedPrompt = prompt; return rich; },
    });
    expect(capturedPrompt).toContain('annotations（6–12 条）');
    expect(capturedPrompt).toContain('至少 2 条 kind 为 strength');
    expect(capturedPrompt).toContain('improvement');
    expect(capturedPrompt).toContain('overallEvaluation（150–400 字）');
    expect(capturedPrompt).toContain('最多 5 条 suggestions');
    expect(report.overallEvaluation).toContain('整篇总评');
    expect(report.responses[0].criteria[0].improvement).toBe('标准 A 的提升方向 1。');
    expect(report.responses[0].annotations).toHaveLength(2);
    expect(report.responses[0].annotations![1].paragraph).toBe(1);
  });

  it('逐句批注原句没有逐字命中作文时带校验反馈重试，纠正后成功', async () => {
    const invalid = structuredClone(aiReport) as typeof aiReport & {
      responses: Array<typeof aiReport.responses[number] & {
        annotations?: Array<{ paragraph: number; excerpt: string; kind: 'strength' | 'issue'; criterion?: string; title: string; comment: string; action?: string }>;
      }>;
    };
    const annotation = {
      paragraph: 1, excerpt: '分析正文', kind: 'issue' as const, criterion: 'B',
      title: '需要补足推理', comment: '只给结论，没有解释。', action: '补一句手法如何影响读者。',
    };
    invalid.responses[0].annotations = [{ ...annotation, excerpt: '作文里不存在的批注原句' }];
    const valid = structuredClone(invalid);
    valid.responses[0].annotations = [annotation];
    const prompts: string[] = [];
    let call = 0;
    const report = await buildGradingReport(input, {
      ...dependencies,
      generate: async (prompt) => {
        prompts.push(prompt);
        call += 1;
        return call === 1 ? invalid : valid;
      },
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('逐句批注证据核验失败');
    expect(prompts[1]).toContain('annotations[].excerpt');
    expect(report.responses[0].annotations![0].excerpt).toBe('分析正文');
  });

  it('逐张追加的多页原文图片全部送交视觉模型，并按上传顺序标注页码', async () => {
    const secondImage = { ...sourceImage, id: '44444444-4444-4444-8444-444444444444', name: '原文2.png' };
    const multiInput = {
      ...imageInput,
      responses: [{ ...imageInput.responses[0], sourceFiles: [sourceImage, secondImage] }],
    };
    const refs = collectGradingImages(multiInput);
    expect(refs.map((item) => ({ name: item.material.name, page: item.sourcePage, total: item.sourcePageCount }))).toEqual([
      { name: '原文.png', page: 1, total: 2 },
      { name: '原文2.png', page: 2, total: 2 },
    ]);

    let capturedPrompt = '';
    let capturedImages: Array<{ material: { name: string }; sourcePage?: number; sourcePageCount?: number }> = [];
    await buildGradingReport(multiInput, {
      retrieve: async () => ({ knowledge: [], samples: [] }),
      loadImage: async (_userId, material) => ({ bytes: Uint8Array.from([material.name.length]), mimeType: 'image/png' }),
      generate: async (prompt, options = {}) => {
        capturedPrompt = prompt;
        capturedImages = (options.images ?? []) as typeof capturedImages;
        return aiReport;
      },
    });
    expect(capturedImages.map((item) => item.material.name)).toEqual(['原文.png', '原文2.png']);
    expect(capturedImages.map((item) => [item.sourcePage, item.sourcePageCount])).toEqual([[1, 2], [2, 2]]);
    expect(capturedPrompt).toContain('应答 1 被分析原文图片（第 1/2 页）');
    expect(capturedPrompt).toContain('应答 1 被分析原文图片（第 2/2 页）');
  });
});
