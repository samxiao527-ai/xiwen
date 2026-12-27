import { describe, expect, it, vi } from 'vitest';
import { coordinateChat, carryGradingSlotsFromHistory, type CoordinatorDependencies, type CoordinatorInput } from '@/lib/chat/coordinator';
import type { ChatContext } from '@/lib/chat/schema';
import type { ChatObject } from '@/lib/chat/objects';
import type { Memory } from '@/lib/memory/schema';
import type { Task } from '@/lib/tasks/schema';
import type { QaResult } from '@/lib/qa/schema';
import type { listPrivateDrafts } from '@/lib/profile/service';
import type { AnalysisSnapshotItem } from '@/lib/analysis/schema';

const NOW = new Date('2026-11-17T10:00:00.000Z');

const PAPER2_SLOTS = {
  assessmentType: 'paper2',
  level: 'SL',
  question: '比较两位作者如何表现孤独。',
  works: ['作品甲', '作品乙'],
  content: '作者甲通过寒冷与夜晚的意象表现孤独，节奏缓慢而克制。'.repeat(3),
};

const PAPER1_SLOTS = {
  assessmentType: 'paper1',
  level: 'SL',
  paper1Responses: [{
    sourceText: '被分析原文：黄昏的街道与孤独的行人。'.repeat(2),
    guidingQuestion: '视觉元素如何建构意义？',
    content: '学生分析正文第一段，讨论色彩选择与孤独的关系。'.repeat(2),
  }],
};

const ESSAY_A: ChatObject = {
  type: 'essay', id: 'ee111111-1111-4111-8111-111111111111', title: '孤独比较一稿', createdAt: '2026-11-10T08:00:00.000Z',
  assessmentType: 'paper2', level: 'SL',
};
const ESSAY_B: ChatObject = {
  type: 'essay', id: 'ee222222-2222-4222-8222-222222222222', title: '孤独比较二稿', createdAt: '2026-11-15T08:00:00.000Z',
  assessmentType: 'paper2', level: 'HL',
};
const REPORT_A: ChatObject = {
  type: 'report', id: 'ee333333-3333-4333-8333-333333333333', title: '孤独比较一稿 报告', createdAt: '2026-11-11T08:00:00.000Z', status: 'complete',
};

function memory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: 'mem-1', userId: 'user-1', kind: 'explicit', category: 'preference',
    content: '我的默认级别是 HL', status: 'active',
    validFrom: null, validTo: null, sourceTaskId: null,
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', sources: [],
    ...overrides,
  };
}

function makeInput(overrides: Partial<CoordinatorInput> = {}): CoordinatorInput {
  return {
    userId: 'user-1',
    message: '帮我看看',
    candidate: { demands: [{ task: 'capability_intro', slots: {} }] },
    context: emptyContext(),
    conversationId: 'conv-1',
    clientRequestId: 'req-1',
    now: NOW,
    ...overrides,
  };
}

function emptyContext(): ChatContext {
  return { currentObject: null, pendingConfirmation: null, pendingScope: null };
}

function demand(task: string, slots: Record<string, unknown> = {}) {
  return { demands: [{ task, slots }] };
}

function makeDeps(overrides: Partial<CoordinatorDependencies> = {}) {
  const answerQuestion = vi.fn<(input: { userId: string; conversationId?: string; question: string; paragraph?: string }) => Promise<QaResult>>(async () => ({
    kind: 'answer',
    message: '',
    claims: [{
      text: '作者意图应先点明修辞手法，再解释其效果。',
      citations: [{ chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 12, pageEnd: 12, excerpt: '作者意图……', kind: 'official_guide' as const }],
    }],
    paragraphFeedback: null,
    conversationId: 'conv-1',
    messageId: 'm-1',
  }));
  const createTask = vi.fn(async (input: { kind: 'grading' | 'cross_essay_analysis'; userId: string; idempotencyKey: string; input: unknown }) => ({
    id: 'task-1', userId: input.userId, kind: input.kind, status: 'pending', stage: 'queued',
    input: input.input, result: null, idempotencyKey: input.idempotencyKey,
    completedUnits: 0, totalUnits: 3, attemptCount: 0, leaseExpiresAt: null, error: null,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  }) as Task);
  const runNextTaskUnit = vi.fn(async () => ({
    id: 'task-1', userId: 'user-1', kind: 'grading', status: 'complete', stage: 'complete',
    input: {}, result: { reportId: 'rep-1', essayId: 'e-9', totalScore: 15, maxScore: 30 },
    idempotencyKey: 'k', completedUnits: 3, totalUnits: 3, attemptCount: 1, leaseExpiresAt: null, error: null,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  }) as Task);
  const listObjects = vi.fn(async () => [ESSAY_A, ESSAY_B, REPORT_A] as ChatObject[]);
  const listScopeEssays = vi.fn(async (): Promise<AnalysisSnapshotItem[]> => []);
  const getLatestTask = vi.fn(async (): Promise<Task | null> => null);
  const listRevisions = vi.fn(async () => [
    { revisionId: 'rev-1', revisionNumber: 1, origin: 'submitted', createdAt: '2026-11-10T08:00:00.000Z', totalScore: 15, maxScore: 30 },
    { revisionId: 'rev-2', revisionNumber: 2, origin: 'submitted', createdAt: '2026-11-12T08:00:00.000Z', totalScore: 18, maxScore: 30 },
  ]);
  const listReports = vi.fn(async () => [REPORT_A] as ChatObject[]);
  const listConversations = vi.fn(async () => [{ id: 'conv-1', title: ' earlier chat ', updatedAt: '2026-11-16T00:00:00.000Z' }]);
  const listDrafts = vi.fn(async (): Promise<Array<Awaited<ReturnType<typeof listPrivateDrafts>>[number]>> => []);
  const tryListMemories = vi.fn(async () => ({ memories: [] as Memory[], warning: null }));
  const tryUpsertExplicitMemory = vi.fn(async () => ({ memory: memory(), created: true, warning: null }));
  const deleteMemory = vi.fn(async () => undefined);
  const savePrivateDraft = vi.fn(async () => ({ essayId: 'e-8', revisionId: 'rev-8' }));
  const deleteEssay = vi.fn(async () => undefined);
  const clearProfile = vi.fn(async () => ({ essays: 2, revisions: 2, reports: 1, memories: 3 }));
  const requirePilotReportAccess = vi.fn(async () => undefined);
  const loadReportFollowupContext = vi.fn(async () => ({
    title: '孤独比较一稿 报告',
    essayText: '【题目】比较两位作者如何表现孤独。\n【正文】作者甲通过寒冷与夜晚的意象表现孤独。',
    report: { totalScore: 15, maxScore: 30, responses: [], suggestions: [], nextTime: '继续。' },
  }));
  const deps: CoordinatorDependencies = {
    answerQuestion, createTask, runNextTaskUnit, listObjects, listScopeEssays, getLatestTask,
    listRevisions, listReports, listConversations, listDrafts,
    tryListMemories, tryUpsertExplicitMemory, deleteMemory,
    savePrivateDraft, deleteEssay, clearProfile,
    requirePilotReportAccess, loadReportFollowupContext,
    now: () => NOW,
    timeZone: 'Asia/Shanghai',
    ...overrides,
  };
  return { deps, fns: { answerQuestion, createTask, runNextTaskUnit, listObjects, listScopeEssays, getLatestTask, listRevisions, listReports, listConversations, listDrafts, tryListMemories, tryUpsertExplicitMemory, deleteMemory, savePrivateDraft, deleteEssay, clearProfile, requirePilotReportAccess, loadReportFollowupContext } };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1', userId: 'user-1', kind: 'grading', status: 'running', stage: 'report_pending',
    input: {}, result: null, idempotencyKey: 'k-1',
    completedUnits: 2, totalUnits: 3, attemptCount: 1, leaseExpiresAt: null, error: null,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

describe('聊天协调 · 任务进度查询', () => {
  it('“分析进度”返回最近任务的状态与已完成/总单元数', async () => {
    const getLatestTask = vi.fn(async () => makeTask());
    const { deps, fns } = makeDeps({ getLatestTask });
    const decision = await coordinateChat(makeInput({
      message: '分析进度',
      candidate: demand('task_progress', {}),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('最近任务');
    expect(decision.message).toContain('作文批改');
    expect(decision.message).toContain('已完成 2/3 个处理步骤');
    expect(decision.message).toContain('当前阶段：已保存稿件，等待评分');
    expect(decision.context.currentObject).toMatchObject({ type: 'task', id: 'task-1' });
    expect(getLatestTask).toHaveBeenCalledWith('user-1');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
  });

  it('没有任务记录时如实说明，不调用答疑服务', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '分析进度',
      candidate: demand('task_progress', {}),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('没有任务记录');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
  });

  it('失败任务返回可重试说明，完成批改返回总分', async () => {
    const failedDeps = makeDeps({
      getLatestTask: async () => makeTask({ status: 'failed', stage: 'report_pending', error: '生成内容未通过完整性校验' }),
    });
    const failed = await coordinateChat(makeInput({
      message: '批改好了吗',
      candidate: demand('task_progress', {}),
    }), failedDeps.deps);
    expect(failed.kind).toBe('reply');
    expect(failed.message).toContain('可以安全重试');

    const completeDeps = makeDeps({
      getLatestTask: async () => makeTask({
        status: 'complete', stage: 'complete', completedUnits: 3,
        result: { totalScore: 15, maxScore: 30 },
      }),
    });
    const complete = await coordinateChat(makeInput({
      message: '批改好了吗',
      candidate: demand('task_progress', {}),
    }), completeDeps.deps);
    expect(complete.kind).toBe('reply');
    expect(complete.message).toContain('已完成');
    expect(complete.message).toContain('总分 15/30');
  });
});

describe('聊天协调 · 详细报告分流', () => {
  it('信息齐全的完整批改只提供报告入口，校验权限且不创建任务', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '帮我批改这篇 Paper 2，SL。',
      candidate: demand('grade_essay', { ...PAPER2_SLOTS }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('详细报告');
    if (decision.kind === 'reply') expect(decision.structured).toMatchObject({
      reportHandoff: true,
      reportDraft: { assessmentType: 'paper2', level: 'SL', question: PAPER2_SLOTS.question },
    });
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(fns.requirePilotReportAccess).toHaveBeenCalledWith('user-1');
  });
});

describe('聊天协调 · 能力介绍与答疑', () => {
  it('“你会什么”返回自然语言能力介绍', async () => {
    const { deps } = makeDeps();
    const decision = await coordinateChat(makeInput({ message: '你会什么' }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('批改');
    expect(decision.message).toContain('Paper 1');
    expect(decision.message).toContain('段落');
    expect(decision.message).toContain('共同问题');
  });

  it('问候“你好”被识别为能力介绍，不调用答疑服务', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '你好',
      candidate: demand('qa', { questionText: '你好' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('批改');
    expect(decision.message).toContain('段落');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
  });

  it('“你能做什么？”被识别为能力介绍，不调用答疑服务', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '你能做什么？',
      candidate: demand('qa', { questionText: '你能做什么？' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('批改');
    expect(decision.message).toContain('共同问题');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
  });

  it('普通答疑复用现有答疑服务并保留出处', async () => {
    const { deps, fns } = makeDeps();
    const input = makeInput({
      message: '作者意图应该怎么写进分析段落？',
      candidate: demand('qa', { questionText: '作者意图应该怎么写进分析段落？' }),
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('作者意图应先点明修辞手法');
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
    expect(fns.answerQuestion.mock.calls[0][0]).toMatchObject({ userId: 'user-1', conversationId: 'conv-1' });
    if (decision.kind === 'reply') {
      expect(decision.structured?.qa).toMatchObject({ kind: 'answer' });
      expect(decision.structured?.qa).not.toHaveProperty('thinking');
      expect((decision.structured?.qa as { claims: Array<{ citations: unknown[] }> }).claims[0].citations).toHaveLength(1);
    }
  });

  it('把意图识别给出的检索判断原样传给答疑服务', async () => {
    const { deps, fns } = makeDeps();
    await coordinateChat(makeInput({
      message: '怎么分析作者选择？',
      candidate: demand('qa', {
        questionText: '怎么分析作者选择？',
        retrieval: { needed: true, query: '作者选择 形式特征 意义建构', includeSamples: false },
      }),
    }), deps);
    expect(fns.answerQuestion).toHaveBeenCalledWith(expect.objectContaining({
      retrievalPlan: { needed: true, query: '作者选择 形式特征 意义建构', includeSamples: false },
    }));
  });

  it('检索判断为不需要资料时把 needed=false 传给答疑服务', async () => {
    const { deps, fns } = makeDeps();
    await coordinateChat(makeInput({
      message: '写作时怎么安排段落节奏？',
      candidate: demand('qa', {
        questionText: '写作时怎么安排段落节奏？',
        retrieval: { needed: false, query: '', includeSamples: false },
      }),
    }), deps);
    expect(fns.answerQuestion).toHaveBeenCalledWith(expect.objectContaining({
      retrievalPlan: { needed: false, query: '', includeSamples: false },
    }));
  });

  it('结构化答疑结果把 presentation 一并写入 decision.structured.qa', async () => {
    const presentation = {
      summary: { text: '先给结论。', citations: [] },
      keyPoints: [{ text: '一个要点。', citations: [] }],
      sections: [{ heading: '分节标题', blocks: [{ text: '分节正文。', citations: [] }] }],
    };
    const { deps } = makeDeps({
      answerQuestion: async () => ({
        kind: 'answer',
        message: '',
        claims: [
          { text: presentation.summary.text, citations: [] },
          { text: presentation.keyPoints[0].text, citations: [] },
          { text: presentation.sections[0].blocks[0].text, citations: [] },
        ],
        presentation,
        conversationId: 'conv-1',
        messageId: 'm-1',
      }),
    });
    const decision = await coordinateChat(makeInput({
      message: '作者意图怎么分析？',
      candidate: demand('qa', { questionText: '作者意图怎么分析？' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    if (decision.kind === 'reply') {
      expect((decision.structured?.qa as { presentation?: unknown }).presentation).toEqual(presentation);
      expect(decision.message).toContain('先给结论。');
      expect(decision.message).toContain('分节正文。');
    }
  });

  it('意图为空时考纲关键词仍进入答疑服务而非报错', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: 'Paper 2 Criterion C 满分是多少？',
      candidate: { demands: [] },
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(fns.answerQuestion).toHaveBeenCalledWith(expect.objectContaining({
      question: 'Paper 2 Criterion C 满分是多少？',
    }));
  });

  it('知识问题中的段落槽位不进入免费答疑', async () => {
    const { deps, fns } = makeDeps();
    const paragraph = '这一段指出作者使用反复的修辞手法，增强了语势。';
    const input = makeInput({
      message: `作者意图怎么写？${paragraph}`,
      candidate: demand('qa', { questionText: '作者意图怎么写？', paragraph }),
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('reply');
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
    expect(fns.answerQuestion.mock.calls[0][0]).toMatchObject({ userId: 'user-1', question: '作者意图怎么写？' });
    expect(fns.answerQuestion.mock.calls[0][0]).not.toHaveProperty('paragraph');
    expect(decision.message).toContain('作者意图应先点明修辞手法');
  });

  it('纯段落请求不输出段落点评或分数对象', async () => {
    const { deps, fns } = makeDeps();
    const paragraph = '这一段指出作者使用反复的修辞手法，增强了语势。';
    const input = makeInput({
      message: `看看这段话哪里需要改。${paragraph}`,
      candidate: demand('paragraph_feedback', { paragraph }),
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('reply');
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
    expect(fns.answerQuestion.mock.calls[0][0]).not.toHaveProperty('paragraph');
    expect(JSON.stringify(decision)).not.toContain('paragraphFeedback');
  });

  it('附件文本不进入免费答疑', async () => {
    const { deps, fns } = makeDeps();
    const input = makeInput({
      message: '这段哪里需要改？',
      attachments: [{ filename: '段落.txt', text: '上传的段落正文内容。' }],
      candidate: demand('paragraph_feedback', {}),
    });
    await coordinateChat(input, deps);
    expect(fns.answerQuestion.mock.calls[0][0]).not.toHaveProperty('paragraph');
    expect(JSON.stringify(fns.answerQuestion.mock.calls[0][0])).not.toContain('上传的段落正文内容');
  });

  it('记忆读取故障返回结构化警告且不阻塞答疑', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({
        memories: [],
        warning: { code: 'memory_unavailable' as const, operation: 'list_memories', message: '学习记忆暂不可用，本次答复未使用长期记忆' },
      }),
    });
    const input = makeInput({
      message: '作者意图怎么写？',
      candidate: demand('qa', { questionText: '作者意图怎么写？' }),
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('reply');
    expect(decision.warning).toMatchObject({ code: 'memory_unavailable', operation: 'list_memories' });
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
  });

  it('多需求消息第一需求缺信息时先追问，不提前执行后续需求', async () => {
    const { deps, fns } = makeDeps();
    const input = makeInput({
      message: '批改这篇，再帮我看看作者意图怎么写',
      candidate: {
        demands: [
          { task: 'grade_essay', slots: { ...PAPER2_SLOTS, level: null } },
          { task: 'qa', slots: { questionText: '作者意图怎么写？' } },
        ],
      },
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('clarification');
    if (decision.kind === 'clarification') {
      expect(decision.missing.join()).toContain('SL');
      expect(decision.missing.join()).toContain('HL');
    }
    expect(fns.answerQuestion).not.toHaveBeenCalled();
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(decision.queued?.join()).toContain('答疑');
  });

  it('多需求全部可执行时按顺序合并为一条回复', async () => {
    const { deps } = makeDeps();
    const input = makeInput({
      message: '你会什么？另外作者意图怎么写？',
      candidate: {
        demands: [
          { task: 'capability_intro', slots: {} },
          { task: 'qa', slots: { questionText: '作者意图怎么写？' } },
        ],
      },
    });
    const decision = await coordinateChat(input, deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('批改');
    expect(decision.message).toContain('作者意图应先点明修辞手法');
    if (decision.kind === 'reply') {
      expect(decision.steps?.map((step) => step.task)).toEqual(['capability_intro', 'qa']);
    }
  });

  it('意图不明时简短追问并给出示例，不执行任何操作', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '嗯',
      candidate: { demands: [{ task: null, slots: {} }] },
    }), deps);
    expect(decision.kind).toBe('clarification');
    expect(decision.message).toContain('Paper 1');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
    expect(fns.createTask).not.toHaveBeenCalled();
  });
});

describe('聊天协调 · 单篇批改分流前的信息校验', () => {
  it('Paper 1 HL 只给一篇应答时一次性追问缺项', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '批改这篇 Paper 1，HL。',
      candidate: demand('grade_essay', { ...PAPER1_SLOTS, level: 'HL' }),
    }), deps);
    expect(decision.kind).toBe('clarification');
    if (decision.kind === 'clarification') expect(decision.missing.join()).toContain('两篇');
    expect(fns.createTask).not.toHaveBeenCalled();
  });

  it('缺 Paper 类型、级别、作品时分别追问', async () => {
    const { deps } = makeDeps();
    const noType = await coordinateChat(makeInput({
      message: '帮我批改这篇。',
      candidate: demand('grade_essay', { level: 'SL', content: PAPER2_SLOTS.content, question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'] }),
    }), deps);
    expect(noType.kind).toBe('clarification');
    if (noType.kind === 'clarification') expect(noType.missing.join()).toContain('Paper');

    const noLevel = await coordinateChat(makeInput({
      message: '批改这篇 Paper 2。',
      candidate: demand('grade_essay', { ...PAPER2_SLOTS, level: null }),
    }), deps);
    expect(noLevel.kind).toBe('clarification');
    if (noLevel.kind === 'clarification') expect(noLevel.missing.join()).toContain('SL');

    const noWorks = await coordinateChat(makeInput({
      message: '批改这篇 Paper 2，SL。',
      candidate: demand('grade_essay', { ...PAPER2_SLOTS, works: null }),
    }), deps);
    expect(noWorks.kind).toBe('clarification');
    if (noWorks.kind === 'clarification') expect(noWorks.missing.join()).toContain('作品');
  });
});

describe('聊天协调 · 仅作文正文的快速评估', () => {
  const ESSAY_TEXT = '作者通过下定义与举例说明“追求名牌”这一现象，降低了读者的理解难度。'.repeat(3);

  it('Paper 1 只有附件正文时直接给出大致评估，不追问原文与引导题、不创建报告任务', async () => {
    const generateQuickReview = vi.fn(async () => '大致评估：A 4 分，B 3 分，C 3 分，D 4 分，总分约 13–15 / 20。');
    const { deps, fns } = makeDeps({ generateQuickReview });
    const decision = await coordinateChat(makeInput({
      message: 'SL P1',
      candidate: demand('grade_essay', { assessmentType: 'paper1', level: 'SL' }),
      attachments: [{ filename: 'Image (4).jpeg', text: ESSAY_TEXT }],
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('大致评估');
    expect(decision.message).toContain('正式详细报告');
    expect(generateQuickReview).toHaveBeenCalledWith({ level: 'SL', content: ESSAY_TEXT });
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(fns.requirePilotReportAccess).not.toHaveBeenCalled();
  });

  it('Paper 1 无任何正文时仍追问作文内容', async () => {
    const generateQuickReview = vi.fn(async () => '不应被调用');
    const { deps } = makeDeps({ generateQuickReview });
    const decision = await coordinateChat(makeInput({
      message: 'SL P1',
      candidate: demand('grade_essay', { assessmentType: 'paper1', level: 'SL' }),
    }), deps);
    expect(decision.kind).toBe('clarification');
    expect(generateQuickReview).not.toHaveBeenCalled();
  });

  it('原文与引导题齐全时仍走正式报告入口，不做快速评估', async () => {
    const generateQuickReview = vi.fn(async () => '不应被调用');
    const { deps } = makeDeps({ generateQuickReview });
    const decision = await coordinateChat(makeInput({
      message: '批改这篇 Paper 1，SL。',
      candidate: demand('grade_essay', { ...PAPER1_SLOTS }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('详细报告');
    if (decision.kind === 'reply') expect(decision.structured).toMatchObject({ reportHandoff: true });
    expect(generateQuickReview).not.toHaveBeenCalled();
  });

  it('快速评估模型失败时给出可重试提示而非追问循环', async () => {
    const generateQuickReview = vi.fn(async () => { throw new Error('provider down'); });
    const { deps } = makeDeps({ generateQuickReview });
    const decision = await coordinateChat(makeInput({
      message: '能多少分',
      candidate: demand('grade_essay', { assessmentType: 'paper1', level: 'SL' }),
      attachments: [{ filename: 'a.jpg', text: ESSAY_TEXT }],
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('重试');
  });
});

describe('聊天协调 · 历史槽位回填', () => {
  it('从用户历史消息回填级别与卷别，短追问不再重复追问', () => {
    const candidate = { demands: [{ task: 'grade_essay', slots: { assessmentType: null, level: null } }] };
    const result = carryGradingSlotsFromHistory(candidate, [
      { role: 'user', content: '批改一下我的作文' },
      { role: 'assistant', content: '还需要补齐以下信息：' },
      { role: 'user', content: 'SL P1' },
      { role: 'user', content: '能多少分' },
    ]) as { demands: Array<{ slots: Record<string, unknown> }> };
    expect(result.demands[0].slots.level).toBe('SL');
    expect(result.demands[0].slots.assessmentType).toBe('paper1');
  });

  it('不覆盖本轮已给出的槽位，也不从助手消息里取值', () => {
    const candidate = { demands: [{ task: 'grade_essay', slots: { level: 'HL' } }] };
    const result = carryGradingSlotsFromHistory(candidate, [
      { role: 'assistant', content: '这次课程级别是 SL 还是 HL？' },
      { role: 'user', content: '能多少分' },
    ]) as { demands: Array<{ slots: Record<string, unknown> }> };
    expect(result.demands[0].slots.level).toBe('HL');
    expect(result.demands[0].slots.assessmentType).toBeUndefined();
  });

  it('非批改意图不受影响', () => {
    const candidate = { demands: [{ task: 'qa', slots: {} }] };
    const result = carryGradingSlotsFromHistory(candidate, [
      { role: 'user', content: 'SL P1' },
    ]) as { demands: Array<{ slots: Record<string, unknown> }> };
    expect(result.demands[0].slots.level).toBeUndefined();
  });
});

describe('聊天协调 · 跨作文分析', () => {

  const snapshotItem = (essayId: string, title: string, revisionId: string) => ({
    essayId, revisionId, revisionNumber: 1, title,
    assessmentType: 'paper2' as const, level: 'SL' as const, origin: 'submitted' as const,
    savedAt: '2026-11-10T08:00:00.000Z',
    studentContent: '正文', question: null, works: null, sourceText: null, guidingQuestion: null,
  });

  it('分析前返回范围确认清单，不创建任务', async () => {
    const { deps, fns } = makeDeps({
      listScopeEssays: async () => [snapshotItem('ee111111-1111-4111-8111-111111111111', '孤独比较一稿', 'rev-a'), snapshotItem('ee222222-2222-4222-8222-222222222222', '孤独比较二稿', 'rev-b')],
    });
    const decision = await coordinateChat(makeInput({
      message: '我最近 30 天的作文有什么共同问题？',
      candidate: demand('cross_essay_analysis', { days: 30 }),
    }), deps);
    expect(decision.kind).toBe('analysis_scope');
    expect(fns.createTask).not.toHaveBeenCalled();
    if (decision.kind === 'analysis_scope') {
      expect(decision.readingList.map((item) => item.title)).toEqual(['孤独比较一稿', '孤独比较二稿']);
      expect(decision.essayCount).toBe(2);
      expect(decision.singleEssay).toBe(false);
      expect(decision.asOf).toBe(NOW.toISOString());
      expect(decision.message).toContain('确认');
      expect(decision.context.pendingScope?.request).toEqual({ days: 30 });
    }
  });

  it('只有一篇作文时提示只能给出单篇观察', async () => {
    const { deps } = makeDeps({
      listScopeEssays: async () => [snapshotItem('ee111111-1111-4111-8111-111111111111', '孤独比较一稿', 'rev-a')],
    });
    const decision = await coordinateChat(makeInput({
      message: '我最近 30 天的作文有什么共同问题？',
      candidate: demand('cross_essay_analysis', { days: 30 }),
    }), deps);
    expect(decision.kind).toBe('analysis_scope');
    if (decision.kind === 'analysis_scope') {
      expect(decision.singleEssay).toBe(true);
      expect(decision.message).toContain('单篇');
    }
  });

  it('范围内没有已保存作文时直接说明', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '我最近 30 天的作文有什么共同问题？',
      candidate: demand('cross_essay_analysis', { days: 30 }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('没有找到');
    expect(fns.createTask).not.toHaveBeenCalled();
  });

  it('用户确认后才创建分析任务，且使用创建时刻锚定的相对请求', async () => {
    const { deps, fns } = makeDeps({
      listScopeEssays: async () => [snapshotItem('ee111111-1111-4111-8111-111111111111', '孤独比较一稿', 'rev-a'), snapshotItem('ee222222-2222-4222-8222-222222222222', '孤独比较二稿', 'rev-b')],
    });
    const first = await coordinateChat(makeInput({
      message: '我最近 30 天的作文有什么共同问题？',
      candidate: demand('cross_essay_analysis', { days: 30 }),
    }), deps);
    if (first.kind !== 'analysis_scope') throw new Error('应先返回范围确认');

    const second = await coordinateChat(makeInput({
      message: '确认',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: first.context,
    }), deps);
    expect(second.kind).toBe('task_created');
    expect(fns.createTask).toHaveBeenCalledOnce();
    const created = fns.createTask.mock.calls[0][0];
    expect(created.kind).toBe('cross_essay_analysis');
    // 相对请求原样保留；同时传入服务端契约（asOf + 固定稿件集合），
    // 由 Task 4 按该契约计划与快照，确认后的新稿不能混入、缺失不能顶替。
    expect(created.input).toMatchObject({ days: 30, asOf: NOW.toISOString(), expectedRevisionIds: ['rev-a', 'rev-b'] });
    expect(created.input).not.toHaveProperty('timeRange');
    // 长任务不在确认请求内联执行，由客户端经任务 API 推进。
    expect(fns.runNextTaskUnit).not.toHaveBeenCalled();
    if (second.kind === 'task_created') {
      expect(second.task.status).toBe('pending');
      expect(second.context.pendingScope).toBeNull();
    }
  });

  it('客户端确认通道 accept:false 取消范围确认', async () => {
    const { deps, fns } = makeDeps({
      listScopeEssays: async () => [snapshotItem('ee111111-1111-4111-8111-111111111111', '孤独比较一稿', 'rev-a')],
    });
    const first = await coordinateChat(makeInput({
      message: '我最近 30 天的作文有什么共同问题？',
      candidate: demand('cross_essay_analysis', { days: 30 }),
    }), deps);
    if (first.kind !== 'analysis_scope' || !first.context.pendingScope) throw new Error('缺少待确认范围');
    const second = await coordinateChat(makeInput({
      message: '先不用了',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'cancel' } }] },
      context: first.context,
      confirmation: { id: first.context.pendingScope.id, accept: false },
    }), deps);
    expect(second.kind).toBe('reply');
    expect(second.message).toContain('取消');
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(second.context.pendingScope).toBeNull();
  });
});

describe('聊天协调 · 记忆管理', () => {
  it('查看记忆返回列表', async () => {
    const { deps } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const decision = await coordinateChat(makeInput({
      message: '你记住了关于我的哪些内容？',
      candidate: demand('memory_manage', { memoryOperation: 'list' }),
    }), deps);
    expect(decision.kind).toBe('memory_result');
    if (decision.kind === 'memory_result') {
      expect(decision.memories?.map((item) => item.content)).toContain('我的默认级别是 HL');
    }
  });

  it('新增明确记忆走 tryUpsert 原语并给出确认', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '记住，我的默认级别是 HL。',
      candidate: demand('memory_manage', { memoryOperation: 'add', memoryCategory: 'preference', memoryContent: '我的默认级别是 HL' }),
    }), deps);
    expect(decision.kind).toBe('memory_result');
    expect(fns.tryUpsertExplicitMemory).toHaveBeenCalledWith('user-1', { category: 'preference', content: '我的默认级别是 HL' });
    expect(decision.message).toContain('已记住');
  });

  it('记忆保存故障返回结构化警告而不阻塞主线', async () => {
    const { deps } = makeDeps({
      tryUpsertExplicitMemory: async () => ({
        memory: null, created: false,
        warning: { code: 'memory_unavailable' as const, operation: 'save_explicit_memory', message: '学习记忆暂不可用，本次未能保存记忆' },
      }),
    });
    const decision = await coordinateChat(makeInput({
      message: '记住，我的默认级别是 HL。',
      candidate: demand('memory_manage', { memoryOperation: 'add', memoryCategory: 'preference', memoryContent: '我的默认级别是 HL' }),
    }), deps);
    expect(decision.kind).toBe('memory_result');
    expect(decision.warning).toMatchObject({ code: 'memory_unavailable', operation: 'save_explicit_memory' });
    expect(decision.message).toContain('未能保存');
  });

  it('删除记忆必须先经过服务端确认状态，模型不能直接删除', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const decision = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete', memoryId: 'mem-attacker-supplied' }),
    }), deps);
    expect(decision.kind).toBe('confirmation');
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    if (decision.kind === 'confirmation') {
      // 目标只能来自服务端记忆列表，绝不采用模型提供的标识。
      expect(decision.confirmation.type).toBe('delete_memory');
      expect(decision.confirmation.targetId).toBe('mem-1');
      expect(decision.confirmation.targetId).not.toBe('mem-attacker-supplied');
      expect(decision.context.pendingConfirmation?.type).toBe('delete_memory');
    }
  });

  it('多条记忆时按内容与类别确定性匹配删除目标，不取最新一条', async () => {
    const olderTeacher = memory({ id: 'mem-teacher', content: '老师要求每周写一篇议论文', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' });
    const newestLevel = memory({ id: 'mem-level', content: '我的默认级别是 HL', createdAt: '2026-11-16T00:00:00.000Z', updatedAt: '2026-11-16T00:00:00.000Z' });
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [newestLevel, olderTeacher], warning: null }),
    });
    const decision = await coordinateChat(makeInput({
      message: '忘掉老师要求那条。',
      candidate: demand('memory_manage', { memoryOperation: 'delete', memoryCategory: 'preference', memoryContent: '老师要求' }),
    }), deps);
    expect(decision.kind).toBe('confirmation');
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    if (decision.kind === 'confirmation') {
      // 最新一条是默认级别，不是老师要求；必须命中内容匹配的那条。
      expect(decision.confirmation.targetId).toBe('mem-teacher');
      expect(decision.confirmation.targetId).not.toBe('mem-level');
    }
  });

  it('删除记忆无唯一匹配时列出候选追问，不猜测', async () => {
    const first = memory({ id: 'mem-a', content: '老师要求每周写议论文', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' });
    const second = memory({ id: 'mem-b', content: '老师要求先列提纲', createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-02T00:00:00.000Z' });
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [first, second], warning: null }),
    });
    const decision = await coordinateChat(makeInput({
      message: '忘掉老师要求那条。',
      candidate: demand('memory_manage', { memoryOperation: 'delete', memoryContent: '老师要求' }),
    }), deps);
    expect(decision.kind).toBe('clarification');
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    if (decision.kind === 'clarification') {
      expect(decision.candidates?.map((candidate) => candidate.id).sort()).toEqual(['mem-a', 'mem-b']);
      // 候选明细只在结构化卡片里展示，正文保持一句话，避免重复渲染。
      expect(decision.message).not.toContain('老师要求每周写议论文');
      expect(decision.candidates?.map((candidate) => candidate.label).join('\n')).toContain('老师要求每周写议论文');
      expect(decision.candidates?.map((candidate) => candidate.label).join('\n')).toContain('老师要求先列提纲');
    }
    expect(decision.context.pendingConfirmation).toBeNull();
  });

  it('用户文本确认后才执行删除', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const first = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete' }),
    }), deps);
    if (first.kind !== 'confirmation') throw new Error('应先请求确认');
    const second = await coordinateChat(makeInput({
      message: '确认',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: first.context,
    }), deps);
    expect(second.kind).toBe('reply');
    expect(fns.deleteMemory).toHaveBeenCalledWith('user-1', 'mem-1');
    expect(second.message).toContain('已删除');
    expect(second.context.pendingConfirmation).toBeNull();
  });

  it('模型声称“已确认”但用户没有确认时不执行删除', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const first = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete' }),
    }), deps);
    if (first.kind !== 'confirmation') throw new Error('应先请求确认');
    const second = await coordinateChat(makeInput({
      message: '那最近一篇作文是什么？',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: first.context,
    }), deps);
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(second.context.pendingConfirmation?.type).toBe('delete_memory');
    expect(second.message).toContain('确认');
  });

  it('已下线的清除全部学习记忆意图不再进入确认或执行', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '清除全部学习记忆。',
      candidate: demand('memory_manage', { memoryOperation: 'clear' }),
    }), deps);
    expect(decision.kind).toBe('clarification');
    expect(decision.context.pendingConfirmation).toBeNull();
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(fns.deleteEssay).not.toHaveBeenCalled();
    expect(fns.clearProfile).not.toHaveBeenCalled();
  });

  it('过期确认不再执行', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const expired = {
      id: 'pend-1', type: 'delete_memory' as const, targetId: 'mem-1', targetLabel: '我的默认级别是 HL',
      createdAt: '2026-11-17T09:00:00.000Z', expiresAt: '2026-11-17T09:10:00.000Z',
    };
    const decision = await coordinateChat(makeInput({
      message: '确认',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: { ...emptyContext(), pendingConfirmation: expired },
    }), deps);
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(decision.context.pendingConfirmation).toBeNull();
  });

  it('含新需求的确认样文本不触发 pending 删除，且新需求正常执行', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const first = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete' }),
    }), deps);
    if (first.kind !== 'confirmation') throw new Error('应先请求确认');

    const second = await coordinateChat(makeInput({
      message: '好的，那这篇也删了吧',
      candidate: demand('qa', { questionText: '那这篇也删了吧？' }),
      context: first.context,
    }), deps);
    expect(second.kind).toBe('reply');
    // 新需求不能被吞：答疑照常执行；pending 删除未被误触发。
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(second.context.pendingConfirmation?.type).toBe('delete_memory');
    expect(second.message).toContain('待确认');
  });

  it('非纯确认的追问文本不执行 pending 删除', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const first = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete' }),
    }), deps);
    if (first.kind !== 'confirmation') throw new Error('应先请求确认');
    const second = await coordinateChat(makeInput({
      message: '确认一下那篇作文的分数',
      candidate: demand('qa', { questionText: '那篇作文的分数是多少？' }),
      context: first.context,
    }), deps);
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(second.context.pendingConfirmation?.type).toBe('delete_memory');
  });

  it('严格白名单内的纯确认短文本仍可执行', async () => {
    const { deps, fns } = makeDeps({
      tryListMemories: async () => ({ memories: [memory()], warning: null }),
    });
    const first = await coordinateChat(makeInput({
      message: '忘掉刚才那条老师要求。',
      candidate: demand('memory_manage', { memoryOperation: 'delete' }),
    }), deps);
    if (first.kind !== 'confirmation') throw new Error('应先请求确认');
    for (const text of ['确认', '好的', '删吧']) {
      const decision = await coordinateChat(makeInput({
        message: text,
        candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
        context: first.context,
      }), deps);
      expect(fns.deleteMemory).toHaveBeenCalledWith('user-1', 'mem-1');
      expect(decision.message).toContain('已删除');
      break;
    }
  });
});

describe('聊天协调 · 对象与管理', () => {
  it('带正文的修改诉求进入报告分流，不在对话内创建评分任务', async () => {
    const { deps, fns } = makeDeps();
    const context: ChatContext = {
      ...emptyContext(),
      currentObject: { type: 'essay', id: 'ee111111-1111-4111-8111-111111111111', title: '孤独比较一稿', at: NOW.toISOString() },
    };
    const newContent = '修改后的正文：作者甲的意象选择更趋克制。'.repeat(2);
    const decision = await coordinateChat(makeInput({
      message: `修改这篇：${newContent}`,
      candidate: demand('revise_essay', { assessmentType: 'paper2', level: 'SL', question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: newContent }),
      context,
    }), deps);
    expect(decision.kind).toBe('reply');
    if (decision.kind === 'reply') expect(decision.structured).toMatchObject({ reportHandoff: true });
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(fns.requirePilotReportAccess).toHaveBeenCalledWith('user-1');
  });

  it('模糊的作文指代列出候选而不擅自选择', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '看看孤独比较这篇的修改轨迹。',
      candidate: demand('revise_essay', { objectReference: '孤独比较' }),
    }), deps);
    expect(decision.kind).toBe('clarification');
    if (decision.kind === 'clarification') {
      expect(decision.candidates?.map((candidate) => candidate.id)).toEqual(['ee222222-2222-4222-8222-222222222222', 'ee111111-1111-4111-8111-111111111111']);
    }
    expect(fns.listRevisions).not.toHaveBeenCalled();
  });

  it('指代解析到单个对象后切换当前对象', async () => {
    const { deps } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '看看《孤独比较二稿》的修改轨迹。',
      candidate: demand('revise_essay', { objectReference: '孤独比较二稿' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.context.currentObject).toMatchObject({ type: 'essay', id: 'ee222222-2222-4222-8222-222222222222' });
    expect(decision.message).toContain('第 2 稿');
  });

  it('查看修改轨迹返回各稿与分数变化', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '这篇的修改轨迹。',
      candidate: demand('revise_essay', { objectReference: '孤独比较一稿' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(fns.listRevisions).toHaveBeenCalledWith('user-1', 'ee111111-1111-4111-8111-111111111111');
    expect(decision.message).toContain('第 1 稿');
    expect(decision.message).toContain('第 2 稿');
  });

  it('历史报告列表与导出当前报告', async () => {
    const { deps } = makeDeps();
    const listed = await coordinateChat(makeInput({
      message: '我的历史报告。',
      candidate: demand('report_history', {}),
    }), deps);
    expect(listed.kind).toBe('reply');
    expect(listed.message).toContain('孤独比较一稿 报告');

    const exported = await coordinateChat(makeInput({
      message: '导出这份报告。',
      candidate: demand('report_history', { reportAction: 'export' }),
      context: { ...emptyContext(), currentObject: { type: 'report', id: 'ee333333-3333-4333-8333-333333333333', title: '孤独比较一稿 报告', at: NOW.toISOString() } },
    }), deps);
    expect(exported.kind).toBe('reply');
    if (exported.kind === 'reply') {
      expect(exported.structured?.export).toEqual({ reportId: 'ee333333-3333-4333-8333-333333333333', title: '孤独比较一稿 报告' });
    }
  });

  it('删除作文需确认后执行，且只删目标作文', async () => {
    const { deps, fns } = makeDeps();
    const first = await coordinateChat(makeInput({
      message: '删除《孤独比较一稿》这篇作文。',
      candidate: demand('conversation_manage', { manageOperation: 'delete_essay', objectReference: '孤独比较一稿' }),
    }), deps);
    expect(first.kind).toBe('confirmation');
    if (first.kind === 'confirmation') {
      expect(first.confirmation.type).toBe('delete_essay');
      expect(first.confirmation.targetId).toBe('ee111111-1111-4111-8111-111111111111');
    }
    const second = await coordinateChat(makeInput({
      message: '确认',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: first.context,
    }), deps);
    expect(fns.deleteEssay).toHaveBeenCalledWith('user-1', 'ee111111-1111-4111-8111-111111111111');
    expect(second.message).toContain('已删除');
  });

  it('清空全部学习档案是高风险操作，需确认短语', async () => {
    const { deps, fns } = makeDeps();
    const first = await coordinateChat(makeInput({
      message: '把我的学习档案全部清空。',
      candidate: demand('conversation_manage', { manageOperation: 'clear_profile' }),
    }), deps);
    expect(first.kind).toBe('confirmation');
    if (first.kind === 'confirmation') expect(first.confirmation.type).toBe('clear_profile');
    const second = await coordinateChat(makeInput({
      message: '确认',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
      context: first.context,
    }), deps);
    expect(fns.clearProfile).toHaveBeenCalledWith('user-1', 'DELETE');
    expect(second.message).toContain('档案');
  });

  it('“保存这篇”把草稿存入私人档案', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '保存这篇。',
      candidate: demand('conversation_manage', { manageOperation: 'save_draft', ...PAPER2_SLOTS }),
    }), deps);
    expect(decision.kind).toBe('memory_result');
    expect(fns.savePrivateDraft).toHaveBeenCalledOnce();
    if (decision.kind === 'memory_result') {
      expect(decision.savedDraft).toEqual({ essayId: 'e-8', revisionId: 'rev-8' });
    }
  });

  it('对话列表作为普通回复返回', async () => {
    const { deps } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '我有哪些对话？',
      candidate: demand('conversation_manage', { manageOperation: 'list_conversations' }),
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('earlier chat');
  });
});

describe('聊天协调 · 模型边界', () => {
  it('模型即使附加分数或对象标识也不能触发聊天内评分任务', async () => {
    const { deps, fns } = makeDeps();
    const tampered = {
      demands: [{
        task: 'grade_essay',
        slots: { ...PAPER2_SLOTS, score: 30, essayId: 'essay-of-another-user', admin: true, memoryId: 'm-x' },
      }],
    };
    const decision = await coordinateChat(makeInput({ message: '批改这篇 Paper 2，SL。', candidate: tampered }), deps);
    expect(decision.kind).toBe('reply');
    expect(JSON.stringify(decision)).not.toContain('essay-of-another-user');
    expect(fns.createTask).not.toHaveBeenCalled();
    expect(fns.requirePilotReportAccess).toHaveBeenCalledWith('user-1');
  });

  it('没有待确认状态时，伪造的确认意图不会执行任何删除', async () => {
    const { deps, fns } = makeDeps();
    const decision = await coordinateChat(makeInput({
      message: '那就按你说的办吧。',
      candidate: { demands: [{ task: 'conversation_manage', slots: { manageOperation: 'confirm' } }] },
    }), deps);
    expect(decision.kind).not.toBe('confirmation');
    expect(fns.deleteMemory).not.toHaveBeenCalled();
    expect(fns.deleteEssay).not.toHaveBeenCalled();
    expect(fns.clearProfile).not.toHaveBeenCalled();
  });
});

describe('聊天协调 · 历史报告追问', () => {
  const REPORT_OBJECT = { type: 'report' as const, id: REPORT_A.id, title: REPORT_A.title, at: NOW.toISOString() };

  it('本人报告追问在撤销生成权限后仍加载上下文', async () => {
    const requirePilotReportAccess = vi.fn(async () => { throw new Error('access revoked'); });
    const { deps, fns } = makeDeps({ requirePilotReportAccess });
    const decision = await coordinateChat(makeInput({
      message: '这份报告里我的比较段哪里最弱？',
      candidate: demand('qa', { questionText: '这份报告里我的比较段哪里最弱？' }),
      context: { ...emptyContext(), currentObject: REPORT_OBJECT },
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(fns.loadReportFollowupContext).toHaveBeenCalledWith('user-1', REPORT_A.id);
    expect(fns.answerQuestion).toHaveBeenCalledOnce();
    expect(requirePilotReportAccess).not.toHaveBeenCalled();
    const qaInput = fns.answerQuestion.mock.calls[0][0] as { reportContext?: { title: string } };
    expect(qaInput.reportContext?.title).toBe('孤独比较一稿 报告');
  });

  it('他人报告按不存在处理，不调用答疑服务', async () => {
    const { deps, fns } = makeDeps({ loadReportFollowupContext: async () => null });
    const decision = await coordinateChat(makeInput({
      message: '这份报告讲了什么？',
      candidate: demand('qa', { questionText: '这份报告讲了什么？' }),
      context: { ...emptyContext(), currentObject: REPORT_OBJECT },
    }), deps);
    expect(decision.kind).toBe('reply');
    expect(decision.message).toContain('不存在');
    expect(fns.answerQuestion).not.toHaveBeenCalled();
  });

  it('免费通用聊天不携带报告上下文', async () => {
    const { deps, fns } = makeDeps();
    await coordinateChat(makeInput({
      message: '作者意图应该怎么写进分析段落？',
      candidate: demand('qa', { questionText: '作者意图应该怎么写进分析段落？' }),
    }), deps);
    expect(fns.requirePilotReportAccess).not.toHaveBeenCalled();
    const qaInput = fns.answerQuestion.mock.calls[0][0] as { reportContext?: unknown };
    expect(qaInput.reportContext).toBeUndefined();
  });
});
