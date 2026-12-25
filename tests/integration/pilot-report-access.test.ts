import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/lib/tasks/schema';
import type { ChatContext } from '@/lib/chat/schema';

const mocks = vi.hoisted(() => {
  class PilotReportAccessError extends Error {
    readonly status = 403;
    readonly code = 'PILOT_REPORT_ACCESS_REQUIRED';
    constructor() {
      super('当前账号未加入机构试点');
      this.name = 'PilotReportAccessError';
    }
  }
  class EntitlementError extends Error {
    readonly status = 402;
    constructor(readonly code: string) {
      super(code);
      this.name = 'EntitlementError';
    }
  }
  class ReportAccessError extends Error {
    constructor(readonly code: string) {
      super(code);
      this.name = 'ReportAccessError';
    }
  }
  class TaskNotFoundError extends Error {}
  class TaskConflictError extends Error {}
  class InvalidTaskTransitionError extends Error {}
  class ConversationNotFoundError extends Error {}
  class FreeQaDeniedError extends Error {
    constructor(readonly code: string, message: string) {
      super(message);
    }
  }
  return {
    PilotReportAccessError,
    ReportAccessError,
    authState: { userId: 'user-1' },
    requirePilotReportAccess: vi.fn(),
    hasPilotReportAccess: vi.fn(),
    requireReportAccess: vi.fn(),
    reserveAnyReportCredit: vi.fn(),
    attachReportToReservation: vi.fn(),
    commitReportCredit: vi.fn(),
    releaseReportCredit: vi.fn(),
    reserveGradingTaskCredit: vi.fn(),
    syncGradingTaskCredit: vi.fn(),
    recoverExpiredReportCredits: vi.fn(),
    listFullAccessReportIds: vi.fn(),
    EntitlementError,
    createRevisionForGrading: vi.fn(),
    createPendingReport: vi.fn(),
    completeReport: vi.fn(),
    failReport: vi.fn(),
    gradeEssay: vi.fn(),
    getOwnedReportDetail: vi.fn(),
    createTask: vi.fn(),
    retryTask: vi.fn(),
    runNextTaskUnit: vi.fn(),
    getOwnedTask: vi.fn(),
    TaskNotFoundError,
    TaskConflictError,
    InvalidTaskTransitionError,
    generateChatIntent: vi.fn(),
    generateQuickEssayReview: vi.fn(),
    answerQuestion: vi.fn(),
    modelUsage: vi.fn(),
    tryListMemories: vi.fn(),
    clearMemories: vi.fn(),
    deleteMemory: vi.fn(),
    tryUpsertExplicitMemory: vi.fn(),
    findConversationIdByClientRequest: vi.fn(),
    findReplay: vi.fn(),
    getOrCreateConversation: vi.fn(),
    loadRecentAttachments: vi.fn(),
    loadRecentMessages: vi.fn(),
    saveChatTurn: vi.fn(),
    ConversationNotFoundError,
    beginUsageCall: vi.fn(),
    commitFreeQaUsage: vi.fn(),
    recordUsageCost: vi.fn(),
    releaseFreeQaReservation: vi.fn(),
    reserveFreeQa: vi.fn(),
    safelyReleaseFreeQaReservation: vi.fn(),
    FreeQaDeniedError,
  };
});

vi.mock('@/lib/access/pilot', () => ({
  PilotReportAccessError: mocks.PilotReportAccessError,
  hasPilotReportAccess: mocks.hasPilotReportAccess,
  requirePilotReportAccess: mocks.requirePilotReportAccess,
}));
vi.mock('@/lib/auth', () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireUser: () => Promise.resolve({ id: mocks.authState.userId, email: 'student@example.test' }),
}));
vi.mock('@/lib/entitlements/service', () => ({
  EntitlementError: mocks.EntitlementError,
  ReportAccessError: mocks.ReportAccessError,
  requireReportAccess: mocks.requireReportAccess,
  reserveAnyReportCredit: mocks.reserveAnyReportCredit,
  attachReportToReservation: mocks.attachReportToReservation,
  commitReportCredit: mocks.commitReportCredit,
  releaseReportCredit: mocks.releaseReportCredit,
  reserveGradingTaskCredit: mocks.reserveGradingTaskCredit,
  syncGradingTaskCredit: mocks.syncGradingTaskCredit,
  recoverExpiredReportCredits: mocks.recoverExpiredReportCredits,
  listFullAccessReportIds: mocks.listFullAccessReportIds,
}));
vi.mock('@/lib/grading/persistence', () => ({
  RevisionMismatchError: class RevisionMismatchError extends Error {},
  createRevisionForGrading: mocks.createRevisionForGrading,
  createPendingReport: mocks.createPendingReport,
  completeReport: mocks.completeReport,
  failReport: mocks.failReport,
}));
vi.mock('@/lib/grading/service', () => ({ gradeEssay: mocks.gradeEssay }));
vi.mock('@/lib/grading/report-detail', () => ({ getOwnedReportDetail: mocks.getOwnedReportDetail }));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock('@/lib/tasks/runner', () => ({
  createTask: mocks.createTask,
  retryTask: mocks.retryTask,
  runNextTaskUnit: mocks.runNextTaskUnit,
  getOwnedTask: mocks.getOwnedTask,
  TaskNotFoundError: mocks.TaskNotFoundError,
  TaskConflictError: mocks.TaskConflictError,
  InvalidTaskTransitionError: mocks.InvalidTaskTransitionError,
}));
vi.mock('@/lib/ai', () => ({
  generateChatIntent: mocks.generateChatIntent,
  generateQuickEssayReview: mocks.generateQuickEssayReview,
}));
vi.mock('@/lib/qa/service', () => ({
  answerQuestion: mocks.answerQuestion,
  modelUsage: mocks.modelUsage,
}));
vi.mock('@/lib/memory/service', () => ({
  tryListMemories: mocks.tryListMemories,
  clearMemories: mocks.clearMemories,
  deleteMemory: mocks.deleteMemory,
  tryUpsertExplicitMemory: mocks.tryUpsertExplicitMemory,
}));
vi.mock('@/lib/chat/service', () => ({
  findConversationIdByClientRequest: mocks.findConversationIdByClientRequest,
  findReplay: mocks.findReplay,
  getOrCreateConversation: mocks.getOrCreateConversation,
  loadRecentAttachments: mocks.loadRecentAttachments,
  loadRecentMessages: mocks.loadRecentMessages,
  saveChatTurn: mocks.saveChatTurn,
  ConversationNotFoundError: mocks.ConversationNotFoundError,
}));
vi.mock('@/lib/usage/service', () => ({
  beginUsageCall: mocks.beginUsageCall,
  commitFreeQaUsage: mocks.commitFreeQaUsage,
  recordUsageCost: mocks.recordUsageCost,
  releaseFreeQaReservation: mocks.releaseFreeQaReservation,
  reserveFreeQa: mocks.reserveFreeQa,
  safelyReleaseFreeQaReservation: mocks.safelyReleaseFreeQaReservation,
}));
vi.mock('@/lib/usage/types', () => ({ FreeQaDeniedError: mocks.FreeQaDeniedError }));

import { POST as postReport } from '@/app/api/reports/route';
import { GET as getReport } from '@/app/api/reports/[id]/route';
import { POST as chatRoute } from '@/app/api/chat/route';
import { POST as runTaskRoute } from '@/app/api/tasks/[id]/run/route';
import { POST as retryTaskRoute } from '@/app/api/tasks/[id]/retry/route';
import { coordinateChat } from '@/lib/chat/coordinator';
import { runTaskCronBatch } from '@/lib/tasks/cron';
import { toUserErrorMessage } from '@/lib/ui-errors';

const gradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};
const gradingSlots = {
  assessmentType: 'paper2', level: 'SL',
  question: gradingInput.question, works: gradingInput.works, content: gradingInput.content,
};
const emptyContext: ChatContext = { currentObject: null, pendingConfirmation: null, pendingScope: null };
const reportId = '11111111-1111-4111-8111-111111111111';

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1', userId: 'user-1', kind: 'grading', status: 'pending', stage: 'queued',
    input: gradingInput, result: null, idempotencyKey: 'key-1', completedUnits: 0, totalUnits: 3,
    attemptCount: 0, leaseExpiresAt: null, error: null,
    createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

function post(path: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const owned = (id: string) => ({ params: Promise.resolve({ id }) });
const denied = () => new mocks.PilotReportAccessError();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authState.userId = 'user-1';
  mocks.requirePilotReportAccess.mockResolvedValue(undefined);
  mocks.hasPilotReportAccess.mockResolvedValue(true);
  mocks.requireReportAccess.mockResolvedValue(undefined);
  mocks.reserveAnyReportCredit.mockResolvedValue({ reservationId: 'reservation-1', attemptToken: 'attempt-1' });
  mocks.attachReportToReservation.mockResolvedValue(undefined);
  mocks.commitReportCredit.mockResolvedValue(undefined);
  mocks.releaseReportCredit.mockResolvedValue(undefined);
  mocks.reserveGradingTaskCredit.mockResolvedValue({});
  mocks.syncGradingTaskCredit.mockResolvedValue(undefined);
  mocks.recoverExpiredReportCredits.mockResolvedValue(0);
  mocks.listFullAccessReportIds.mockResolvedValue(new Set());
  mocks.createRevisionForGrading.mockResolvedValue({ essayId: 'essay-1', revisionId: 'revision-1' });
  mocks.createPendingReport.mockResolvedValue({ reportId });
  mocks.completeReport.mockResolvedValue(undefined);
  mocks.failReport.mockResolvedValue(undefined);
  mocks.gradeEssay.mockResolvedValue({ totalScore: 15, maxScore: 30 });
  mocks.getOwnedReportDetail.mockResolvedValue({ id: reportId, status: 'complete', report: { totalScore: 15 } });
  mocks.createTask.mockResolvedValue(task({ status: 'complete', completedUnits: 3, result: { reportId, essayId: 'essay-1' } }));
  mocks.retryTask.mockResolvedValue(task());
  mocks.runNextTaskUnit.mockResolvedValue(task({ status: 'running', completedUnits: 1 }));
  mocks.getOwnedTask.mockResolvedValue(task());
  mocks.generateChatIntent.mockResolvedValue({ demands: [{ task: 'grade_essay', slots: gradingSlots }] });
  mocks.generateQuickEssayReview.mockResolvedValue('快速评估');
  mocks.answerQuestion.mockResolvedValue({
    kind: 'answer', claims: [{ text: '历史追问回答', citations: [] }], message: '', conversationId: 'conversation-1', messageId: 'message-1',
  });
  mocks.tryListMemories.mockResolvedValue({ memories: [], warning: null });
  mocks.findConversationIdByClientRequest.mockResolvedValue(null);
  mocks.findReplay.mockResolvedValue(null);
  mocks.getOrCreateConversation.mockResolvedValue({ id: 'conversation-1', context: emptyContext });
  mocks.loadRecentAttachments.mockResolvedValue([]);
  mocks.loadRecentMessages.mockResolvedValue([]);
  mocks.saveChatTurn.mockResolvedValue({ userMessageId: 'user-message-1', assistantMessageId: 'assistant-message-1', replayed: false });
});

describe('新详细报告必须具有当前机构试点权限', () => {
  it('直接报告创建：未授权返回 403，且不创建稿件或报告', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const response = await postReport(post('/api/reports', gradingInput));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PILOT_REPORT_ACCESS_REQUIRED' });
    expect(mocks.createRevisionForGrading).not.toHaveBeenCalled();
    expect(mocks.gradeEssay).not.toHaveBeenCalled();
  });

  it('幂等报告创建：未授权返回 403，且不创建任务', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const response = await postReport(post('/api/reports', { ...gradingInput, idempotencyKey: 'pilot-idem-1' }));
    expect(response.status).toBe(403);
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it('聊天详细批改交接：未授权返回 403，且不保存本轮', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const response = await chatRoute(post('/api/chat', { content: '帮我生成详细报告' }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PILOT_REPORT_ACCESS_REQUIRED' });
    expect(mocks.saveChatTurn).not.toHaveBeenCalled();
  });

  it.each(['run', 'retry'] as const)('任务 %s：未授权返回 403，且不推进任务', async (kind) => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    mocks.getOwnedTask.mockResolvedValue(task({ status: kind === 'retry' ? 'failed' : 'pending' }));
    const route = kind === 'run' ? runTaskRoute : retryTaskRoute;
    const response = await route(post(`/api/tasks/task-1/${kind}`), owned('task-1'));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'PILOT_REPORT_ACCESS_REQUIRED' });
    expect(mocks.runNextTaskUnit).not.toHaveBeenCalled();
    expect(mocks.retryTask).not.toHaveBeenCalled();
  });

  it('cron：未授权不执行任何 grading 单元', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const runNextUnit = vi.fn().mockResolvedValue(task({ completedUnits: 1 }));
    await expect(runTaskCronBatch({
      listTasks: async () => [{ id: 'task-1', userId: 'user-1', kind: 'grading', idempotencyKey: 'key-1', completedUnits: 0, updatedAt: task().updatedAt }],
      requireAccess: mocks.requirePilotReportAccess,
      runNextUnit,
    })).resolves.toMatchObject({ tasks: 0, units: 0 });
    expect(runNextUnit).not.toHaveBeenCalled();
  });

  it('有效授权时直接创建、聊天交接和任务运行仍可继续', async () => {
    const direct = await postReport(post('/api/reports', gradingInput));
    expect(direct.status).toBe(200);
    const chat = await chatRoute(post('/api/chat', { content: '帮我生成详细报告' }));
    expect(chat.status).toBe(200);
    const run = await runTaskRoute(post('/api/tasks/task-1/run'), owned('task-1'));
    expect(run.status).toBe(200);
    const retry = await retryTaskRoute(post('/api/tasks/task-1/retry'), owned('task-1'));
    expect(retry.status).toBe(200);
  });
});

describe('权限服务异常失败关闭', () => {
  const failure = new Error('pilot storage unavailable');
  it.each([
    ['report', 502],
    ['chat', 502],
    ['run', 500],
    ['retry', 500],
  ] as const)('%s 不创建或推进任务', async (kind, status) => {
    mocks.requirePilotReportAccess.mockRejectedValue(failure);
    let response: Response;
    if (kind === 'report') response = await postReport(post('/api/reports', gradingInput));
    else if (kind === 'chat') response = await chatRoute(post('/api/chat', { content: '帮我生成详细报告' }));
    else {
      mocks.getOwnedTask.mockResolvedValue(task({ status: kind === 'retry' ? 'failed' : 'pending' }));
      const route = kind === 'run' ? runTaskRoute : retryTaskRoute;
      response = await route(post(`/api/tasks/task-1/${kind}`), owned('task-1'));
    }
    expect(response.status).toBe(status);
    expect(mocks.createRevisionForGrading).not.toHaveBeenCalled();
    expect(mocks.saveChatTurn).not.toHaveBeenCalled();
    expect(mocks.runNextTaskUnit).not.toHaveBeenCalled();
    expect(mocks.retryTask).not.toHaveBeenCalled();
  });

  it('cron 保留底层服务错误且不执行单元', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(failure);
    const runNextUnit = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(runTaskCronBatch({
      listTasks: async () => [{ id: 'task-1', userId: 'user-1', kind: 'grading', idempotencyKey: 'key-1', completedUnits: 0, updatedAt: task().updatedAt }],
      requireAccess: mocks.requirePilotReportAccess,
      runNextUnit,
    })).rejects.toBe(failure);
    expect(runNextUnit).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('撤销后的历史数据与所有权边界', () => {
  it('本人历史报告 GET 不依赖当前白名单或旧付费权益', async () => {
    mocks.requireReportAccess.mockRejectedValue(new mocks.ReportAccessError('payment_required'));
    const response = await getReport(new Request(`http://localhost/api/reports/${reportId}`), owned(reportId));
    expect(response.status).toBe(200);
    expect(mocks.requireReportAccess).not.toHaveBeenCalled();
    expect(mocks.requirePilotReportAccess).not.toHaveBeenCalled();
  });

  it('本人历史报告追问仍加载上下文，不调用新报告闸门', async () => {
    mocks.requireReportAccess.mockRejectedValue(new mocks.ReportAccessError('payment_required'));
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const loadReportFollowupContext = vi.fn().mockResolvedValue({ title: '历史报告', essayText: '原文', report: { totalScore: 15 } });
    const decision = await coordinateChat({
      userId: 'user-1', message: '继续解释这条评语',
      candidate: { demands: [{ task: 'qa', slots: { questionText: '继续解释这条评语' } }] },
      context: { ...emptyContext, currentObject: { type: 'report', id: reportId, title: '历史报告', at: '2026-12-22T00:00:00.000Z' } },
    }, { answerQuestion: mocks.answerQuestion, loadReportFollowupContext });
    expect(decision.message).toContain('历史追问回答');
    expect(loadReportFollowupContext).toHaveBeenCalledWith('user-1', reportId);
    expect(mocks.answerQuestion).toHaveBeenCalledWith(expect.objectContaining({ reportContext: expect.any(Object) }));
    expect(mocks.requireReportAccess).not.toHaveBeenCalled();
    expect(mocks.requirePilotReportAccess).not.toHaveBeenCalled();
  });

  it('跨用户历史报告读取仍为 404，且不触发试点校验', async () => {
    mocks.getOwnedReportDetail.mockResolvedValue(null);
    const response = await getReport(new Request(`http://localhost/api/reports/${reportId}`), owned(reportId));
    expect(response.status).toBe(404);
    expect(mocks.requirePilotReportAccess).not.toHaveBeenCalled();
  });

  it('跨用户任务在校验所有权时保持 404', async () => {
    mocks.getOwnedTask.mockRejectedValue(new mocks.TaskNotFoundError());
    const response = await runTaskRoute(post('/api/tasks/task-1/run'), owned('task-1'));
    expect(response.status).toBe(404);
    expect(mocks.requirePilotReportAccess).not.toHaveBeenCalled();
  });

  it('普通免费答疑不调用新报告闸门', async () => {
    mocks.requirePilotReportAccess.mockRejectedValue(denied());
    const decision = await coordinateChat({
      userId: 'user-1', message: '作者意图怎么写？',
      candidate: { demands: [{ task: 'qa', slots: { questionText: '作者意图怎么写？' } }] },
      context: emptyContext,
    }, { answerQuestion: mocks.answerQuestion });
    expect(decision.message).toContain('历史追问回答');
    expect(mocks.requirePilotReportAccess).not.toHaveBeenCalled();
  });
});

describe('用户错误文案', () => {
  it('试点 403 说明新报告受限且历史与免费答疑保留，不包含价格', () => {
    const message = toUserErrorMessage(denied(), 'grading');
    expect(message).toContain('机构试点');
    expect(message).toContain('历史报告');
    expect(message).toContain('免费答疑');
    expect(message).not.toMatch(/99|699|购买|退款/);
  });
});
