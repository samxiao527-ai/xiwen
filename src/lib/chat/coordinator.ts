import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { QaResult, ReportFollowupContext } from '@/lib/qa/schema';
import type { QaRetrievalPlan } from '@/lib/qa/retrieval-plan';
import { answerQuestion } from '@/lib/qa/service';
import { fetchRubricChunks, retrieveKnowledge } from '@/lib/knowledge/retrieval';
import { isSyllabusQuestion } from '@/lib/knowledge/syllabus-facts';
import { serverErrorMetadata, taskStageLabel, toUserErrorMessage } from '@/lib/ui-errors';
import { generateQaCandidate } from '@/lib/qa/generate';
import { createTask, runNextTaskUnit } from '@/lib/tasks/runner';
import type { Task } from '@/lib/tasks/schema';
import { requirePilotReportAccess } from '@/lib/access/pilot';
import {
  deleteMemory,
  tryListMemories,
  tryUpsertExplicitMemory,
} from '@/lib/memory/service';
import type { Memory, MemoryWarning } from '@/lib/memory/schema';
import { parseGradingInput, type GradingInput } from '@/lib/grading/schema';
import { generateQuickEssayReview } from '@/lib/ai';
import {
  clearLearningProfile,
  deleteOwnedEssay,
  listPrivateDrafts,
  PROFILE_CLEAR_CONFIRMATION,
  savePrivateDraft,
} from '@/lib/profile/service';
import { resolveAnalysisScope, defaultTimeZone } from '@/lib/analysis/scope';
import { listScopeEssays as listScopeEssaysFromDb } from '@/lib/analysis/service';
import type { AnalysisSnapshotItem } from '@/lib/analysis/schema';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { listChatObjects, objectLabel, resolveObjectReference, type ChatObject } from './objects';
import {
  CAPABILITY_MESSAGE,
} from './prompt';
import {
  parseChatIntentCandidate,
  type ChatContext,
  type ChatDecision,
  type ChatDemand,
  type ChatDemandSlots,
  type ChatTaskKind,
  type PendingConfirmation,
  type PendingScopeConfirmation,
  type SlotSuggestion,
} from './schema';

export interface CoordinatorInput {
  userId: string;
  message: string;
  candidate: unknown;
  context: ChatContext;
  conversationId?: string;
  attachments?: Array<{ filename: string; text?: string }>;
  clientRequestId?: string;
  confirmation?: { id: string; accept: boolean };
  memories?: Memory[];
  memoryWarning?: MemoryWarning | null;
  now?: Date;
}

export interface RevisionSummary {
  revisionId: string;
  revisionNumber: number;
  origin: string;
  createdAt: string;
  totalScore: number | null;
  maxScore: number | null;
}

export interface CoordinatorDependencies {
  admin?: SupabaseClient;
  answerQuestion?: (input: { userId: string; conversationId?: string; question: string; paragraph?: string; reportContext?: ReportFollowupContext; retrievalPlan?: QaRetrievalPlan }) => Promise<QaResult>;
  generateQuickReview?: (input: { level: 'SL' | 'HL'; content: string }) => Promise<string>;
  createTask?: (input: { userId: string; kind: 'grading' | 'cross_essay_analysis'; idempotencyKey: string; input: unknown }) => Promise<Task>;
  runNextTaskUnit?: (taskId: string, userId: string) => Promise<Task>;
  requirePilotReportAccess?: (userId: string) => Promise<void>;
  loadReportFollowupContext?: (userId: string, reportId: string) => Promise<ReportFollowupContext | null>;
  listObjects?: (userId: string) => Promise<ChatObject[]>;
  listRevisions?: (userId: string, essayId: string) => Promise<RevisionSummary[]>;
  listReports?: (userId: string) => Promise<ChatObject[]>;
  listConversations?: (userId: string) => Promise<Array<{ id: string; title: string; updatedAt: string }>>;
  listDrafts?: (userId: string) => Promise<Awaited<ReturnType<typeof listPrivateDrafts>>>;
  listScopeEssays?: (userId: string, request: unknown, now: Date, timeZone: string) => Promise<AnalysisSnapshotItem[]>;
  getLatestTask?: (userId: string) => Promise<Task | null>;
  tryListMemories?: (userId: string) => Promise<{ memories: Memory[]; warning: MemoryWarning | null }>;
  tryUpsertExplicitMemory?: (userId: string, input: unknown) => Promise<{ memory: Memory | null; created: boolean; warning: MemoryWarning | null }>;
  deleteMemory?: (userId: string, memoryId: string) => Promise<void>;
  savePrivateDraft?: (userId: string, input: unknown) => Promise<{ essayId: string; revisionId: string }>;
  deleteEssay?: (userId: string, essayId: string) => Promise<void>;
  clearProfile?: (userId: string, confirmation: string) => Promise<unknown>;
  now?: () => Date;
  timeZone?: string;
  confirmationTtlMs?: number;
  maxUnitsPerRequest?: number;
}

interface ResolvedDependencies {
  answerQuestion: NonNullable<CoordinatorDependencies['answerQuestion']>;
  generateQuickReview: NonNullable<CoordinatorDependencies['generateQuickReview']>;
  createTask: NonNullable<CoordinatorDependencies['createTask']>;
  runNextTaskUnit: NonNullable<CoordinatorDependencies['runNextTaskUnit']>;
  requirePilotReportAccess: NonNullable<CoordinatorDependencies['requirePilotReportAccess']>;
  loadReportFollowupContext: NonNullable<CoordinatorDependencies['loadReportFollowupContext']>;
  listObjects: NonNullable<CoordinatorDependencies['listObjects']>;
  listRevisions: NonNullable<CoordinatorDependencies['listRevisions']>;
  listReports: NonNullable<CoordinatorDependencies['listReports']>;
  listConversations: NonNullable<CoordinatorDependencies['listConversations']>;
  listDrafts: NonNullable<CoordinatorDependencies['listDrafts']>;
  listScopeEssays: NonNullable<CoordinatorDependencies['listScopeEssays']>;
  getLatestTask: NonNullable<CoordinatorDependencies['getLatestTask']>;
  tryListMemories: NonNullable<CoordinatorDependencies['tryListMemories']>;
  tryUpsertExplicitMemory: NonNullable<CoordinatorDependencies['tryUpsertExplicitMemory']>;
  deleteMemory: NonNullable<CoordinatorDependencies['deleteMemory']>;
  savePrivateDraft: NonNullable<CoordinatorDependencies['savePrivateDraft']>;
  deleteEssay: NonNullable<CoordinatorDependencies['deleteEssay']>;
  clearProfile: NonNullable<CoordinatorDependencies['clearProfile']>;
  now: () => Date;
  timeZone: string;
  confirmationTtlMs: number;
  maxUnitsPerRequest: number;
}

function resolveDependencies(deps: CoordinatorDependencies): ResolvedDependencies {
  // 延迟到真正需要默认实现时才创建 admin 客户端，便于测试全量注入假依赖。
  let admin: SupabaseClient | null = deps.admin ?? null;
  const getAdmin = () => {
    if (!admin) admin = createSupabaseAdminClient();
    return admin;
  };
  return {
    // 聊天层统一负责消息持久化；答疑服务只产出答复内容，避免重复写消息。
    answerQuestion: deps.answerQuestion ?? ((input) => answerQuestion(input, {
      retrieve: retrieveKnowledge,
      fetchRubricChunks,
      generate: generateQaCandidate,
      save: async (saveInput) => ({ conversationId: saveInput.conversationId ?? '', messageId: '' }),
    })),
    createTask: deps.createTask ?? createTask,
    generateQuickReview: deps.generateQuickReview ?? generateQuickEssayReview,
    runNextTaskUnit: deps.runNextTaskUnit ?? runNextTaskUnit,
    requirePilotReportAccess: deps.requirePilotReportAccess ?? requirePilotReportAccess,
    loadReportFollowupContext: deps.loadReportFollowupContext ?? loadReportFollowupContext,
    listObjects: deps.listObjects ?? ((userId: string) => listChatObjects(getAdmin(), userId)),
    listRevisions: deps.listRevisions ?? ((userId: string, essayId: string) => listRevisionSummaries(getAdmin(), userId, essayId)),
    listReports: deps.listReports ?? (async (userId: string) => (await listChatObjects(getAdmin(), userId)).filter((object) => object.type === 'report')),
    listConversations: deps.listConversations ?? ((userId: string) => listConversationSummaries(getAdmin(), userId)),
    listDrafts: deps.listDrafts ?? ((userId: string) => listPrivateDrafts(getAdmin(), userId)),
    listScopeEssays: deps.listScopeEssays
      ?? ((userId: string, request: unknown, now: Date, timeZone: string) => listScopeEssaysFromDb(getAdmin(), userId, resolveAnalysisScope(request, now, timeZone))),
    // “分析进度”查询：取该用户最近创建的任务，状态与单元数均来自服务端，模型输出无法注入。
    getLatestTask: deps.getLatestTask ?? (async (userId: string) => {
      const { data, error } = await getAdmin().from('tasks')
        .select('id,user_id,kind,status,stage,input,result,idempotency_key,completed_units,total_units,attempt_count,lease_expires_at,error,created_at,updated_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const row = data as Record<string, unknown>;
      return {
        id: row.id as string,
        userId: row.user_id as string,
        kind: row.kind as Task['kind'],
        status: row.status as Task['status'],
        stage: row.stage as string,
        input: row.input as unknown,
        result: row.result as Record<string, unknown> | null,
        idempotencyKey: row.idempotency_key as string,
        completedUnits: row.completed_units as number,
        totalUnits: row.total_units as number | null,
        attemptCount: row.attempt_count as number,
        leaseExpiresAt: row.lease_expires_at as string | null,
        error: row.error as string | null,
        createdAt: row.created_at as string,
        updatedAt: row.updated_at as string,
      } as Task;
    }),
    tryListMemories: deps.tryListMemories ?? tryListMemories,
    tryUpsertExplicitMemory: deps.tryUpsertExplicitMemory ?? tryUpsertExplicitMemory,
    deleteMemory: deps.deleteMemory ?? ((userId, memoryId) => deleteMemory(userId, memoryId)),
    savePrivateDraft: deps.savePrivateDraft ?? ((userId, input) => savePrivateDraft(getAdmin(), parseGradingInput(input), userId)),
    deleteEssay: deps.deleteEssay ?? ((userId, essayId) => deleteOwnedEssay(getAdmin(), essayId, userId)),
    clearProfile: deps.clearProfile ?? ((userId) => clearLearningProfile(getAdmin(), userId, PROFILE_CLEAR_CONFIRMATION)),
    now: deps.now ?? (() => new Date()),
    timeZone: deps.timeZone ?? defaultTimeZone(),
    confirmationTtlMs: deps.confirmationTtlMs ?? 600_000,
    maxUnitsPerRequest: deps.maxUnitsPerRequest ?? 10,
  };
}

async function listRevisionSummaries(admin: SupabaseClient, userId: string, essayId: string): Promise<RevisionSummary[]> {
  const { data, error } = await admin.from('essay_revisions')
    .select('id,revision_number,origin,created_at').eq('essay_id', essayId).eq('user_id', userId)
    .order('revision_number', { ascending: true });
  if (error) throw error;
  const revisions = (data ?? []) as Array<{ id: string; revision_number: number; origin: string; created_at: string }>;
  const summaries: RevisionSummary[] = [];
  for (const revision of revisions) {
    const { data: report } = await admin.from('reports')
      .select('total_score,max_score').eq('revision_id', revision.id).eq('user_id', userId)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const row = report as { total_score: number | null; max_score: number | null } | null;
    summaries.push({
      revisionId: revision.id,
      revisionNumber: revision.revision_number,
      origin: revision.origin,
      createdAt: revision.created_at,
      totalScore: row?.total_score ?? null,
      maxScore: row?.max_score ?? null,
    });
  }
  return summaries;
}

async function listConversationSummaries(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin.from('conversations')
    .select('id,title,updated_at').eq('user_id', userId)
    .order('updated_at', { ascending: false }).limit(50);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; title: string; updated_at: string }>)
    .map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at }));
}

const ESSAY_CONTEXT_LIMIT = 6_000;
const REPORT_CONTEXT_LIMIT = 8_000;

function truncateContext(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}……` : text;
}

function formatEssayInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const value = input as {
    assessmentType?: string;
    question?: string;
    works?: string[];
    content?: string;
    responses?: Array<{ sourceText?: string; guidingQuestion?: string; content?: string }>;
  };
  if (value.assessmentType === 'paper1' && Array.isArray(value.responses)) {
    return value.responses.map((response, index) => [
      `【应答 ${index + 1} 引导题】${response.guidingQuestion ?? ''}`,
      `【被分析原文】${response.sourceText ?? ''}`,
      `【学生正文】${response.content ?? ''}`,
    ].join('\n')).join('\n\n');
  }
  return [
    value.question ? `【题目】${value.question}` : '',
    Array.isArray(value.works) ? `【作品】${value.works.join(' × ')}` : '',
    `【学生正文】${value.content ?? ''}`,
  ].filter(Boolean).join('\n');
}

// 报告追问上下文：仅按本人所有权加载；作文与报告内容按不可信数据处理并截断。
async function loadReportFollowupContext(userId: string, reportId: string): Promise<ReportFollowupContext | null> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from('reports')
    .select('id,report,essay_revisions!inner(input,essays!inner(title))')
    .eq('id', reportId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as {
    report: unknown;
    essay_revisions: { input: unknown; essays: { title: string } | null } | null;
  };
  return {
    title: row.essay_revisions?.essays?.title ?? '历史报告',
    essayText: truncateContext(formatEssayInput(row.essay_revisions?.input), ESSAY_CONTEXT_LIMIT),
    report: typeof row.report === 'string' ? row.report.slice(0, REPORT_CONTEXT_LIMIT) : row.report,
  };
}

const REPORT_FOLLOWUP_NOT_FOUND_MESSAGE = '这份报告不存在或无权访问。';

const TASK_LABELS: Record<ChatTaskKind, string> = {
  grade_essay: '批改',
  syllabus_fact: '考纲事实查询',
  qa: '答疑',
  paragraph_feedback: '段落点评',
  revise_essay: '修改/修改轨迹',
  report_history: '历史报告',
  cross_essay_analysis: '跨作文分析',
  task_progress: '任务进度',
  memory_manage: '记忆管理',
  conversation_manage: '对话/档案管理',
  capability_intro: '能力介绍',
};

interface BaseState {
  context: ChatContext;
  warning: MemoryWarning | null;
}

function reply(
  message: string,
  state: BaseState,
  extra: Partial<Extract<ChatDecision, { kind: 'reply' }>> = {},
): ChatDecision {
  return { kind: 'reply', message, context: state.context, warning: state.warning, ...extra };
}

function clarification(
  missing: string[],
  message: string,
  state: BaseState,
  extra: Partial<Extract<ChatDecision, { kind: 'clarification' }>> = {},
): ChatDecision {
  return { kind: 'clarification', missing, message, context: state.context, warning: state.warning, ...extra };
}

// 只接受完整消息命中严格白名单的纯确认/取消；任何附带新需求或其他内容的文本
// （如“好的，那这篇也删了吧”“确认一下那篇作文的分数”）都不得触发 pending 删除，
// 应作为普通新需求继续处理，pending 状态保留待显式确认。
const CONFIRM_TEXTS = new Set([
  '确认', '确定', '是的', '可以', '行', '好', '同意', '嗯',
  '好的', '好的确认', '确认删除', '确认清除', '删吧', '删除吧', '清除吧', '清掉吧',
]);
const CANCEL_TEXTS = new Set(['取消', '算了', '不要', '先不用', '不用了', '不删了', '先不删']);

export function confirmationIntent(text: string): 'confirm' | 'cancel' | null {
  const normalized = text.trim().replace(/[。！!，,、；;：:\s]/g, '');
  if (!normalized || normalized.length > 20) return null;
  if (CANCEL_TEXTS.has(normalized)) return 'cancel';
  if (CONFIRM_TEXTS.has(normalized)) return 'confirm';
  return null;
}

const CAPABILITY_INTRO_GREETINGS = /^(?:你好|您好|哈喽|嗨|嘿|hello|hi)$/i;
const CAPABILITY_INTRO_QUESTIONS = /(?:你能做什么|你能帮我做什么|你可以做什么|你会做什么|你有什么功能|有什么功能|会什么|能做什么|你可以帮我做什么|你能干什么|你是做什么的)/i;

export function isCapabilityIntroRequest(text: string): boolean {
  const normalized = text.trim().replace(/[。！!，,、；;：:\s]/g, '');
  if (CAPABILITY_INTRO_GREETINGS.test(normalized)) return true;
  return CAPABILITY_INTRO_QUESTIONS.test(text);
}

// 长期记忆里的默认级别只能作为可更正的预填建议，由确定性规则解析。
export function suggestLevelFromMemories(memories: Memory[]): 'SL' | 'HL' | null {
  for (const memory of memories) {
    if (memory.kind !== 'explicit' || memory.category !== 'preference' || memory.status !== 'active') continue;
    const pinned = /默认级别(?:是|为|：|:)?\s*(HL|SL)/.exec(memory.content);
    if (pinned) return pinned[1] as 'SL' | 'HL';
  }
  for (const memory of memories) {
    if (memory.kind !== 'explicit' || memory.category !== 'preference' || memory.status !== 'active') continue;
    const mentioned = /\b(HL|SL)\b/.exec(memory.content);
    if (mentioned) return mentioned[1] as 'SL' | 'HL';
  }
  return null;
}

export async function coordinateChat(
  input: CoordinatorInput,
  dependencies: CoordinatorDependencies = {},
): Promise<ChatDecision> {
  const deps = resolveDependencies(dependencies);
  const now = input.now ?? deps.now();
  const state: ExecutionState = { context: { ...input.context }, warning: null, lastDecision: null };

  let memories = input.memories;
  if (!memories) {
    const listed = await deps.tryListMemories(input.userId);
    memories = listed.memories;
    if (listed.warning) state.warning = listed.warning;
  } else if (input.memoryWarning) {
    state.warning = input.memoryWarning;
  }

  let demands: ChatDemand[];
  try {
    demands = parseChatIntentCandidate(input.candidate).demands;
  } catch {
    demands = [];
  }

  // 问候与能力询问直接走确定性规则，避免模型把简单问候误识别为 qa 而只返回一句标题。
  if (!demands.some((demand) => demand.task === 'capability_intro') && isCapabilityIntroRequest(input.message)) {
    demands = [{ task: 'capability_intro', slots: {} }];
  }

  // 待确认的破坏性操作优先：目标与范围全部来自服务端状态，模型输出无法绕过。
  if (state.context.pendingConfirmation) {
    if (Date.parse(state.context.pendingConfirmation.expiresAt) <= now.getTime()) {
      state.context.pendingConfirmation = null;
    } else {
      const action = pendingAction(input, state.context.pendingConfirmation);
      if (action === 'confirm') return executeConfirmation(input, deps, state);
      if (action === 'cancel') {
        state.context.pendingConfirmation = null;
        return reply('已取消，未执行任何删除。', state);
      }
    }
  }

  // 待确认的分析范围同样必须先经用户确认。
  if (state.context.pendingScope) {
    if (Date.parse(state.context.pendingScope.expiresAt) <= now.getTime()) {
      state.context.pendingScope = null;
    } else {
      const action = pendingAction(input, state.context.pendingScope);
      if (action === 'confirm') return executeScopeConfirmation(input, deps, state, now);
      if (action === 'cancel') {
        state.context.pendingScope = null;
        return reply('已取消本次分析。', state);
      }
    }
  }

  if (demands.length === 0 && isSyllabusQuestion(input.message)) {
    demands = [{ task: 'syllabus_fact', slots: { questionText: input.message } }];
  }

  if (demands.length === 0) {
    return clarification(
      [],
      '没有听懂你的意思。可以直接说“帮我批改这篇 Paper 1，SL”，或问“作者意图应该怎么写进分析段落？”',
      state,
    );
  }

  const executed: Array<{ task: ChatTaskKind; message: string }> = [];
  for (let index = 0; index < demands.length; index += 1) {
    const demand = demands[index];
    const queued = demands.slice(index + 1).map((rest) => TASK_LABELS[rest.task]);
    const decision = await executeDemand(input, deps, state, now, demand, memories);
    if (decision) {
      return withPendingHint({ ...decision, queued: queued.length ? queued : decision.queued }, state);
    }
    executed.push({ task: demand.task, message: lastStepMessage(state) });
  }

  if (executed.length === 1) {
    const single = state.lastDecision;
    if (!single) return reply('已完成。', state);
    return withPendingHint({ ...single, queued: undefined }, state);
  }
  const message = executed.map((step, index) => `${index + 1}. ${step.message}`).join('\n\n');
  const steps = executed.map((step) => ({ task: step.task, message: step.message }));
  return withPendingHint(reply(message, state, { steps }), state);
}

// executeDemand 返回 null 表示该需求已执行并把结果暂存到 state.lastDecision；
// 返回决策对象表示被阻断（追问/确认/范围确认），需要立即返回。
interface ExecutionState extends BaseState {
  lastDecision: ChatDecision | null;
}

function lastStepMessage(state: ExecutionState): string {
  return state.lastDecision?.message ?? '';
}

function withPendingHint(decision: ChatDecision, state: BaseState): ChatDecision {
  const pending = state.context.pendingConfirmation;
  if (!pending || decision.kind === 'confirmation') return decision;
  const hint = `（待确认：${pending.targetLabel}。回复“确认”执行，或“取消”放弃。）`;
  return { ...decision, message: `${decision.message}\n\n${hint}` };
}

function pendingAction(
  input: CoordinatorInput,
  pending: { id: string },
): 'confirm' | 'cancel' | null {
  if (input.confirmation?.id === pending.id) return input.confirmation.accept ? 'confirm' : 'cancel';
  return confirmationIntent(input.message);
}

async function executeDemand(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  demand: ChatDemand,
  memories: Memory[],
): Promise<ChatDecision | null> {
  const slots = demand.slots;
  switch (demand.task) {
    case 'capability_intro':
      state.lastDecision = reply(CAPABILITY_MESSAGE, state);
      return null;
    case 'syllabus_fact':
    case 'qa':
    case 'paragraph_feedback':
      state.lastDecision = await runQuestion(input, deps, state, slots);
      return null;
    case 'grade_essay':
      state.lastDecision = await runGrading(input, deps, state, now, slots, memories, null);
      return state.lastDecision;
    case 'revise_essay':
      state.lastDecision = await runRevise(input, deps, state, now, slots, memories);
      return state.lastDecision.kind === 'task_created' || state.lastDecision.kind === 'reply' ? null : state.lastDecision;
    case 'report_history':
      state.lastDecision = await runReports(input, deps, state, slots);
      return state.lastDecision.kind === 'reply' ? null : state.lastDecision;
    case 'cross_essay_analysis':
      state.lastDecision = await runAnalysisScope(input, deps, state, now, slots);
      return state.lastDecision;
    case 'task_progress':
      state.lastDecision = await runTaskProgress(input, deps, state, now);
      return null;
    case 'memory_manage':
      state.lastDecision = await runMemory(input, deps, state, now, slots);
      // 确认类决策阻断流程；记忆结果作为已执行步骤参与有序合并。
      return state.lastDecision.kind === 'confirmation' ? state.lastDecision : null;
    case 'conversation_manage':
      state.lastDecision = await runManage(input, deps, state, now, slots, memories);
      return state.lastDecision.kind === 'confirmation' || state.lastDecision.kind === 'clarification'
        ? state.lastDecision
        : null;
    default:
      state.lastDecision = clarification([], '没有听懂你的意思。', state);
      return state.lastDecision;
  }
}

function attachmentText(input: CoordinatorInput): string | null {
  const texts = (input.attachments ?? []).map((attachment) => attachment.text?.trim()).filter((text): text is string => Boolean(text));
  return texts.length ? texts.join('\n\n') : null;
}

// 意图模型对“能多少分”这类短追问经常漏带历史槽位。
// 只从用户明确说过的内容里回填（SL/HL、Paper 1/2、P1/P2），不做任何猜测。
export function carryGradingSlotsFromHistory(
  candidate: unknown,
  recentMessages: Array<{ role: string; content: string }>,
): unknown {
  const demands = (candidate as { demands?: unknown } | null)?.demands;
  if (!Array.isArray(demands)) return candidate;
  const userMessages = recentMessages.filter((message) => message.role === 'user').map((message) => message.content);
  const findLatest = (pattern: RegExp): string | null => {
    for (let index = userMessages.length - 1; index >= 0; index -= 1) {
      const match = userMessages[index].match(pattern);
      if (match) return match[0];
    }
    return null;
  };
  const level = findLatest(/\b(SL|HL)\b/i)?.toUpperCase();
  const paper = findLatest(/\b(paper\s*[12]|p[12])\b/i);
  const assessmentType = paper ? (/[1一]/.test(paper) ? 'paper1' : 'paper2') : null;
  if (!level && !assessmentType) return candidate;
  return {
    ...(candidate as Record<string, unknown>),
    demands: demands.map((demand) => {
      const task = (demand as { task?: unknown } | null)?.task;
      if (task !== 'grade_essay' && task !== 'revise_essay') return demand;
      const slots = { ...(((demand as { slots?: Record<string, unknown> }).slots) ?? {}) };
      if (!slots.level && level) slots.level = level;
      if (!slots.assessmentType && assessmentType) slots.assessmentType = assessmentType;
      return { ...(demand as Record<string, unknown>), slots };
    }),
  };
}

async function runQuestion(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  slots: ChatDemandSlots,
): Promise<ChatDecision> {
  // 免费答疑不接收段落或附件；整篇反馈仍由详细报告流程处理。
  const question = slots.questionText?.trim() || input.message;
  const retrievalPlan = retrievalPlanFromSlots(slots);
  const current = state.context.currentObject;
  if (current?.type === 'report') {
    return runReportFollowup(input, deps, state, current.id, question, retrievalPlan);
  }
  const result = await deps.answerQuestion({
    userId: input.userId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    question,
    ...(retrievalPlan ? { retrievalPlan } : {}),
  });
  return qaReply(result, state);
}

function retrievalPlanFromSlots(slots: ChatDemandSlots): QaRetrievalPlan | undefined {
  const retrieval = slots.retrieval;
  if (!retrieval) return undefined;
  return {
    needed: retrieval.needed,
    query: retrieval.query ?? '',
    includeSamples: Boolean(retrieval.includeSamples),
  };
}

// 报告内追问：只按本人所有权装配历史上下文，撤销生成权限不影响追问；
// 他人报告只返回提示，不泄露任何报告内容。
async function runReportFollowup(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  reportId: string,
  question: string,
  retrievalPlan?: QaRetrievalPlan,
): Promise<ChatDecision> {
  const reportContext = await deps.loadReportFollowupContext(input.userId, reportId);
  if (!reportContext) return reply(REPORT_FOLLOWUP_NOT_FOUND_MESSAGE, state);
  const result = await deps.answerQuestion({
    userId: input.userId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    question,
    ...(reportContext ? { reportContext } : {}),
    ...(retrievalPlan ? { retrievalPlan } : {}),
  });
  return qaReply(result, state);
}

function qaReply(result: QaResult, state: ExecutionState): ChatDecision {
  const answerText = result.kind === 'refusal'
    ? result.message
    : result.claims.map((claim) => claim.text).join('\n\n') || '已收到你的问题，但我暂时没能整理出有效回答。';
  return reply(answerText, state, {
    structured: {
      qa: {
        kind: result.kind,
        claims: result.claims,
        ...(result.presentation ? { presentation: result.presentation } : {}),
      },
    },
  });
}

interface GradingBuild {
  gradingInput: GradingInput;
  missing: string[];
  suggestions: SlotSuggestion[];
  level: 'SL' | 'HL' | null;
}

function buildGradingInput(
  input: CoordinatorInput,
  slots: ChatDemandSlots,
  memories: Memory[],
  essayId: string | null,
): GradingBuild {
  const missing: string[] = [];
  const suggestions: SlotSuggestion[] = [];
  const attached = attachmentText(input);

  let level = slots.level ?? null;
  if (!level) {
    const suggested = suggestLevelFromMemories(memories);
    if (suggested) {
      level = suggested;
      suggestions.push({ field: 'level', value: suggested, source: 'memory' });
    } else {
      missing.push('这次课程级别是 SL 还是 HL？');
    }
  }

  let gradingInput: GradingInput | null = null;
  if (!slots.assessmentType) {
    missing.push('这次是哪类作文：Paper 1（被分析原文＋引导题）还是 Paper 2（题目＋两部作品）？');
  } else if (slots.assessmentType === 'paper1') {
    let responses = slots.paper1Responses ?? [];
    if (responses.length === 0) {
      // 意图模型经常不把附件全文抄进槽位；只要附件里有识别出的正文，就直接作为作文内容，
      // 缺被分析原文／引导题时由 runGrading 走对话内快速评估，而不是反复追问。
      if (attached) {
        responses = [{ content: attached }];
      } else {
        missing.push('请提供被分析原文、引导题和作文正文（可直接粘贴或上传文件）。');
      }
    }
    if (level === 'HL' && responses.length === 1) {
      missing.push('HL Paper 1 必须提供两篇应答，请补充第二篇。');
    }
    if (responses.length > 0 && level) {
      // 模型只填了原文／引导题而漏抄正文时，用附件文本补齐第一篇正文。
      if (attached) {
        responses = responses.map((response, index) => (
          index === 0 && !response.content?.trim() ? { ...response, content: attached } : response
        ));
      }
      gradingInput = {
        course: 'language_literature',
        level,
        assessmentType: 'paper1',
        responses: responses.map((response) => ({
          sourceText: response.sourceText ?? '',
          guidingQuestion: response.guidingQuestion ?? '',
          content: response.content ?? '',
        })),
      };
    }
  } else {
    const works = slots.works;
    const content = slots.content?.trim() || attached || '';
    if (!slots.question?.trim()) missing.push('请提供 Paper 2 所答题目。');
    if (!works || works.length !== 2 || works[0].trim() === works[1].trim()) {
      missing.push('请提供两部不同的作品名称。');
    }
    if (!content) missing.push('请粘贴作文正文或上传文件。');
    if (slots.question?.trim() && works?.length === 2 && works[0].trim() !== works[1].trim() && content && level) {
      gradingInput = {
        course: 'language_literature',
        level,
        assessmentType: 'paper2',
        question: slots.question.trim(),
        works: [works[0].trim(), works[1].trim()],
        content,
      };
    }
  }

  if (gradingInput && essayId) gradingInput = { ...gradingInput, essayId } as GradingInput;
  return { gradingInput: gradingInput as GradingInput, missing, suggestions, level };
}

async function runGrading(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  slots: ChatDemandSlots,
  memories: Memory[],
  essayId: string | null,
): Promise<ChatDecision> {
  let build = buildGradingInput(input, slots, memories, essayId);
  // 旧 ?revise= 入口：会话已播种当前作文、来稿未显式指代对象，且卷别/级别一致时，
  // 把新稿存为原作文的下一稿，而不是新建作文；不一致按新作文处理，绝不强行归并。
  if (!essayId && build.gradingInput && !slots.objectReference?.trim()) {
    const current = state.context.currentObject;
    if (current?.type === 'essay') {
      const match = (await deps.listObjects(input.userId))
        .find((object) => object.type === 'essay' && object.id === current.id);
      if (match
        && match.assessmentType === build.gradingInput.assessmentType
        && match.level === build.gradingInput.level) {
        build = buildGradingInput(input, slots, memories, match.id);
      }
    }
  }
  if (build.missing.length > 0 || !build.gradingInput) {
    // 缺项明细由结构化卡片渲染，正文保持一句话，避免重复展示。
    return clarification(build.missing, '还需要补齐以下信息：', state, {
      suggestions: build.suggestions.length ? build.suggestions : undefined,
    });
  }
  // 只有作文正文、缺被分析原文／引导题：不再循环追问，直接在对话内给出大致评估，
  // 不创建正式报告任务、不占用报告权益；用户补齐原文与引导题后再走完整报告。
  if (build.gradingInput.assessmentType === 'paper1') {
    const responses = build.gradingInput.responses;
    const lacksSource = responses.some((response) => !response.sourceText?.trim() || !response.guidingQuestion?.trim());
    const content = responses.map((response) => response.content?.trim() ?? '').filter(Boolean).join('\n\n');
    if (lacksSource && content) {
      try {
        const review = await deps.generateQuickReview({ level: build.gradingInput.level, content });
        return reply(`${review}\n\n补充被分析原文和引导题后，可以生成带逐项评分与段落批注的正式详细报告。`, state);
      } catch (error) {
        console.warn('[chat] 快速评估失败', serverErrorMetadata(error));
        return reply('已收到你的作文正文。暂时无法生成评估，请稍后重试；也可以补充被分析原文与引导题，我会生成正式详细报告。', state);
      }
    }
  }
  try {
    parseGradingInput(build.gradingInput);
  } catch (error) {
    const message = error instanceof Error && 'issues' in error
      ? (error as { issues: Array<{ message: string }> }).issues[0]?.message
      : '作文内容不符合批改要求。';
    return clarification([message ?? '作文内容不符合批改要求。'], '还需要补齐以下信息：', state);
  }

  // 输入完整后先检查当前试点权限；完整批改仍只在独立报告页确认后执行。
  await deps.requirePilotReportAccess(input.userId);
  return reply('这需要生成详细报告。评分、段落批注和修改建议会在独立报告中呈现。', state, {
    structured: { reportHandoff: true, reportDraft: build.gradingInput },
  });
}

async function resolveReference(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  reference: string | null | undefined,
  allowedTypes: Array<'essay' | 'report' | 'task'>,
) {
  const objects = (await deps.listObjects(input.userId)).filter((object) => allowedTypes.includes(object.type));
  const resolution = resolveObjectReference(objects, reference, state.context.currentObject);
  return { objects, resolution };
}

async function runRevise(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  slots: ChatDemandSlots,
  memories: Memory[],
): Promise<ChatDecision> {
  const { resolution } = await resolveReference(input, deps, state, slots.objectReference, ['essay']);
  if (resolution.status === 'ambiguous') {
    return clarification(
      ['找到多个匹配对象，请指明是哪一篇。'],
      '找到多个匹配对象，请指明是哪一篇：',
      state,
      { candidates: resolution.candidates.map((object) => ({ type: object.type, id: object.id, title: object.title, label: objectLabel(object) })) },
    );
  }
  if (resolution.status === 'unresolved') {
    const objects = (await deps.listObjects(input.userId)).filter((object) => object.type === 'essay').slice(0, 5);
    return clarification(
      ['想修改或查看哪一篇作文？'],
      '想修改或查看哪一篇作文？点击下方选择，或直接告诉我标题。',
      state,
      { candidates: objects.map((object) => ({ type: object.type, id: object.id, title: object.title, label: objectLabel(object) })) },
    );
  }
  const essay = resolution.object;
  state.context.currentObject = { type: 'essay', id: essay.id, title: essay.title, at: now.toISOString() };

  const hasContent = Boolean(slots.content?.trim() || attachmentText(input));
  if (hasContent) {
    return runGrading(input, deps, state, now, slots, memories, essay.id);
  }

  const revisions = await deps.listRevisions(input.userId, essay.id);
  if (revisions.length === 0) {
    return reply(`《${essay.title}》还没有保存过稿件。把修改后的正文发给我，我会存为新的一稿。`, state);
  }
  const lines = revisions.map((revision) => {
    const score = revision.totalScore !== null && revision.maxScore !== null ? `，${revision.totalScore}/${revision.maxScore} 分` : '';
    const origin = revision.origin === 'saved_draft' ? '主动保存的草稿' : '已提交批改';
    return `第 ${revision.revisionNumber} 稿（${revision.createdAt.slice(0, 10)}，${origin}${score}）`;
  });
  return reply(`《${essay.title}》的修改轨迹：\n${lines.join('\n')}\n把修改后的正文发给我，我会存为新的一稿并批改。`, state);
}

async function runReports(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  slots: ChatDemandSlots,
): Promise<ChatDecision> {
  const wantsExport = slots.reportAction === 'export' || Boolean(slots.objectReference?.trim());
  if (wantsExport) {
    const { resolution } = await resolveReference(input, deps, state, slots.objectReference, ['report']);
    if (resolution.status === 'ambiguous') {
      return clarification(
        ['找到多份匹配的报告，请指明是哪一份。'],
        '找到多份匹配的报告，请指明是哪一份：',
        state,
        { candidates: resolution.candidates.map((object) => ({ type: object.type, id: object.id, title: object.title, label: objectLabel(object) })) },
      );
    }
    if (resolution.status === 'unresolved') {
      return clarification(['想导出哪一份报告？'], '想导出哪一份报告？可以对我说“导出《标题》的报告”，或先查看历史报告。', state);
    }
    const reportObject = resolution.object;
    state.context.currentObject = { type: 'report', id: reportObject.id, title: reportObject.title, at: new Date().toISOString() };
    return reply(`报告《${reportObject.title}》已就绪，点击下方按钮打开报告页，打印或另存为 PDF 即可导出。`, state, {
      structured: { export: { reportId: reportObject.id, title: reportObject.title } },
    });
  }

  const reports = await deps.listReports(input.userId);
  if (reports.length === 0) {
    return reply('还没有历史报告。提交一次批改后，这里会列出你的报告。', state);
  }
  const lines = reports.map((report, index) => `${index + 1}. ${objectLabel(report)}${report.status ? `（${report.status === 'complete' ? '已完成' : '生成中'}）` : ''}`);
  return reply(`你的历史报告：\n${lines.join('\n')}\n点击下方报告名即可导出对应报告。`, state, {
    structured: {
      candidates: reports.slice(0, 5).map((report) => ({ type: report.type, id: report.id, title: report.title, label: objectLabel(report) })),
    },
  });
}

async function runAnalysisScope(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  slots: ChatDemandSlots,
): Promise<ChatDecision> {
  const request: Record<string, unknown> = {};
  if (slots.days != null) request.days = slots.days;
  else if (slots.timeRange) request.timeRange = slots.timeRange;
  else request.days = 30;
  if (slots.paperTypeFilter) request.paperType = slots.paperTypeFilter;
  if (slots.worksFilter?.length) request.works = slots.worksFilter;
  if (slots.limit != null) request.limit = slots.limit;
  if (slots.includeSavedDrafts != null) request.includeSavedDrafts = slots.includeSavedDrafts;
  if (slots.revisions) request.revisions = slots.revisions;

  const scope = resolveAnalysisScope(request, now, deps.timeZone);
  const items = await deps.listScopeEssays(input.userId, request, now, deps.timeZone);
  if (items.length === 0) {
    return reply(`在 ${scope.fromDate} 至 ${scope.toDate} 范围内没有找到已提交或已保存的作文，无法分析。你可以先提交批改，或对我说“保存这篇”。`, state);
  }

  const ttl = deps.confirmationTtlMs;
  const pendingScope: PendingScopeConfirmation = {
    id: crypto.randomUUID(),
    request,
    revisionIds: items.map((item) => item.revisionId),
    essayCount: items.length,
    asOf: now.toISOString(),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
  };
  state.context.pendingScope = pendingScope;

  const readingList = items.map((item) => ({
    essayId: item.essayId,
    revisionId: item.revisionId,
    revisionNumber: item.revisionNumber,
    title: item.title,
    assessmentType: item.assessmentType,
    level: item.level,
    origin: item.origin,
    savedAt: item.savedAt,
  }));
  const lines = readingList.map((item) => {
    const paper = item.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2';
    const origin = item.origin === 'saved_draft' ? '主动保存的草稿' : '已提交';
    return `- 《${item.title}》 · ${paper} ${item.level} · 第 ${item.revisionNumber} 稿 · ${item.savedAt.slice(0, 10)}（${origin}）`;
  });
  const singleNote = items.length === 1
    ? '\n只有一篇作文，只能给出单篇观察，不能称为共同问题。'
    : '';
  return {
    kind: 'analysis_scope',
    message: `本次分析将逐篇阅读以下 ${items.length} 篇作文（${scope.fromDate} 至 ${scope.toDate}，截至 ${now.toISOString()}）：\n${lines.join('\n')}${singleNote}\n确认后我会固定这些稿件快照再开始；回复“确认”开始，或告诉我新的时间范围。`,
    context: state.context,
    warning: state.warning,
    asOf: now.toISOString(),
    fromDate: scope.fromDate,
    toDate: scope.toDate,
    essayCount: items.length,
    readingList,
    singleEssay: items.length === 1,
  };
}

// “分析进度”查询：返回该用户最近任务的状态与已完成/总单元数。
// 数据全部来自服务端任务表，模型槽位无法注入任何状态或数量。
async function runTaskProgress(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
): Promise<ChatDecision> {
  const task = await deps.getLatestTask(input.userId);
  if (!task) {
    return reply('当前没有任务记录。提交批改或跨作文分析后，可以随时问我“分析进度”。', state);
  }
  const kindLabel = task.kind === 'cross_essay_analysis' ? '跨作文分析' : '作文批改';
  state.context.currentObject = { type: 'task', id: task.id, title: kindLabel, at: now.toISOString() };
  const units = typeof task.totalUnits === 'number' && task.totalUnits > 0
    ? `，已完成 ${task.completedUnits}/${task.totalUnits} 个处理步骤` : '';
  let detail: string;
  switch (task.status) {
    case 'complete':
      detail = task.kind === 'grading' && typeof task.result?.totalScore === 'number'
        ? `已完成，总分 ${task.result.totalScore}${typeof task.result.maxScore === 'number' ? `/${task.result.maxScore}` : ''}`
        : '已完成';
      break;
    case 'failed':
      detail = '已失败，你的原文与已保存内容不受影响，可以安全重试';
      break;
    case 'cancelled':
      detail = '已取消，已生成的内容已保留';
      break;
    default:
      detail = `${task.status === 'pending' ? '等待执行' : '进行中'}${units}，当前阶段：${taskStageLabel(task.stage)}`;
  }
  return reply(`最近任务：${kindLabel} — ${detail}。`, state);
}

async function executeScopeConfirmation(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
): Promise<ChatDecision> {
  const pending = state.context.pendingScope;
  if (!pending) return reply('当前没有等待确认的分析范围。', state);
  state.context.pendingScope = null;
  const key = `chat-scope:${pending.id}`;
  // createTask 对同一（用户, 幂等键）返回已存在任务：重复确认不会重复创建分析。
  // 契约字段（asOf/expectedRevisionIds）只来自服务端 pending 记录，模型无法注入。
  const task = await deps.createTask({
    userId: input.userId,
    kind: 'cross_essay_analysis',
    idempotencyKey: key,
    input: { ...pending.request, asOf: pending.asOf, expectedRevisionIds: pending.revisionIds },
  });
  state.context.currentObject = { type: 'task', id: task.id, title: '跨作文分析', at: now.toISOString() };
  // 长任务不内联执行：由客户端经任务 API 推进单元，快照在任务创建时刻锚定。
  return {
    kind: 'task_created',
    message: `分析任务已创建，将逐篇阅读 ${pending.essayCount} 篇作文。你可以随时问我“分析进度”。`,
    context: state.context,
    warning: state.warning,
    task,
  };
}

async function runMemory(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  slots: ChatDemandSlots,
): Promise<ChatDecision> {
  const operation = slots.memoryOperation ?? 'list';
  if (operation === 'list') {
    const listed = await deps.tryListMemories(input.userId);
    if (listed.warning && !state.warning) state.warning = listed.warning;
    if (listed.memories.length === 0) {
      return { kind: 'memory_result', message: '我还没有记住关于你的内容。你可以说“记住，我的默认级别是 SL”。', context: state.context, warning: state.warning, memories: [] };
    }
    const lines = listed.memories.map((memory) => `- ${memory.kind === 'explicit' ? '你告诉我的' : '来自分析'}（${memory.category}）：${memory.content}`);
    return { kind: 'memory_result', message: `我记住了这些内容：\n${lines.join('\n')}\n要修改或删除某一条，直接告诉我。`, context: state.context, warning: state.warning, memories: listed.memories };
  }

  if (operation === 'add' || operation === 'update') {
    const content = slots.memoryContent?.trim();
    if (!content) {
      return clarification(['想让我记住什么？'], '想让我记住什么？可以直接说，例如“记住，我的默认级别是 HL”。', state);
    }
    const saved = await deps.tryUpsertExplicitMemory(input.userId, {
      category: slots.memoryCategory ?? 'preference',
      content,
    });
    if (saved.warning && !state.warning) state.warning = saved.warning;
    const message = saved.memory
      ? `已记住：${content}`
      : '本次未能保存记忆（学习记忆暂不可用），请稍后重试。';
    return { kind: 'memory_result', message, context: state.context, warning: state.warning, memory: saved.memory };
  }

  if (operation === 'delete') {
    const listed = await deps.tryListMemories(input.userId);
    if (listed.warning && !state.warning) state.warning = listed.warning;
    const candidates = listed.memories.filter((memory) => memory.kind === 'explicit' && memory.status === 'active');
    const matches = matchMemories(candidates, slots.memoryCategory ?? null, slots.memoryContent ?? null);
    if (matches.length === 0) {
      return clarification(
        ['没有找到匹配的记忆。'],
        '没有找到匹配的记忆。你明确告诉过我的内容如下，请指出要删除哪一条。',
        state,
        { candidates: memoryCandidates(candidates) },
      );
    }
    if (matches.length > 1) {
      return clarification(
        ['找到多条匹配的记忆，请指出是哪一条。'],
        '找到多条匹配的记忆，请指出是哪一条：',
        state,
        { candidates: memoryCandidates(matches) },
      );
    }
    const target = matches[0];
    return requestConfirmation(input, state, deps, now, {
      type: 'delete_memory',
      targetId: target.id,
      targetLabel: `记忆“${target.content.slice(0, 50)}”`,
    }, `要删除这条记忆吗？\n“${target.content.slice(0, 50)}”\n删除后不可恢复；你的作文与报告不受影响。回复“确认”删除，或“取消”。`);
  }

  return reply('如需移除学习记忆，请在学习记忆管理中逐条删除。', state);
}

function normalizeMemoryText(text: string): string {
  return text.replace(/[\s，。！？、,.!?''"“”]/g, '');
}

// 删除目标只能来自服务端记忆内容与槽位 memoryContent/category 的确定性匹配：
// 唯一命中才进入确认；多命中列候选追问；绝不猜测或取“最新一条”。
function matchMemories(candidates: Memory[], category: Memory['category'] | null, contentNeedle: string | null): Memory[] {
  const needle = contentNeedle?.trim() ? normalizeMemoryText(contentNeedle.trim()) : null;
  return candidates.filter((memory) => {
    if (category && memory.category !== category) return false;
    if (!needle) return true;
    const haystack = normalizeMemoryText(memory.content);
    return haystack === needle || haystack.includes(needle) || needle.includes(haystack);
  });
}

function memoryCandidates(candidates: Memory[]): Array<{ type: string; id: string; title: string; label: string }> {
  return candidates.map((memory) => ({
    type: 'memory',
    id: memory.id,
    title: memory.content.slice(0, 50),
    label: `${memory.content}（${memory.category}，记于 ${memory.createdAt.slice(0, 10)}）`,
  }));
}

function requestConfirmation(
  input: CoordinatorInput,
  state: ExecutionState,
  deps: ResolvedDependencies,
  now: Date,
  init: Omit<PendingConfirmation, 'id' | 'createdAt' | 'expiresAt'>,
  message: string,
): ChatDecision {
  const ttl = deps.confirmationTtlMs;
  const pending: PendingConfirmation = {
    ...init,
    id: crypto.randomUUID(),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
  };
  state.context.pendingConfirmation = pending;
  return { kind: 'confirmation', message, context: state.context, warning: state.warning, confirmation: pending };
}

async function executeConfirmation(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
): Promise<ChatDecision> {
  const pending = state.context.pendingConfirmation;
  if (!pending) return reply('当前没有等待确认的操作。', state);
  state.context.pendingConfirmation = null;
  try {
    switch (pending.type) {
      case 'delete_memory':
        await deps.deleteMemory(input.userId, pending.targetId!);
        if (state.context.currentObject?.id === pending.targetId) state.context.currentObject = null;
        return reply('已删除该条记忆。', state);
      case 'delete_essay':
        await deps.deleteEssay(input.userId, pending.targetId!);
        if (state.context.currentObject?.id === pending.targetId) state.context.currentObject = null;
        return reply(`作文《${pending.targetLabel}》已删除。依赖它的分析记忆已标记失效，明确记忆不受影响。`, state);
      case 'clear_profile':
        await deps.clearProfile(input.userId, PROFILE_CLEAR_CONFIRMATION);
        state.context.currentObject = null;
        return reply('学习档案已全部清除，包括作文、稿件、报告和学习记忆。', state);
      default:
        return reply('未知确认类型，未执行任何操作。', state);
    }
  } catch (error) {
    console.error('[chat] 确认操作失败', serverErrorMetadata(error));
    return reply(toUserErrorMessage(error, 'operation'), state);
  }
}

async function runManage(
  input: CoordinatorInput,
  deps: ResolvedDependencies,
  state: ExecutionState,
  now: Date,
  slots: ChatDemandSlots,
  memories: Memory[],
): Promise<ChatDecision> {
  const operation = slots.manageOperation ?? 'list_conversations';
  switch (operation) {
    case 'list_conversations': {
      const conversations = await deps.listConversations(input.userId);
      if (conversations.length === 0) return reply('还没有其他对话。', state);
      const lines = conversations.map((conversation, index) => `${index + 1}. ${conversation.title}（更新于 ${conversation.updatedAt.slice(0, 10)}）`);
      return reply(`你的对话：\n${lines.join('\n')}`, state);
    }
    case 'list_drafts': {
      const drafts = await deps.listDrafts(input.userId);
      if (drafts.length === 0) return reply('没有主动保存的私人草稿。', state);
      const lines = drafts.map((draft) => `- 《${draft.title}》 · ${draft.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} ${draft.level} · ${draft.revisions.length} 份草稿`);
      return reply(`你主动保存的草稿（不会与已批改稿件混淆）：\n${lines.join('\n')}`, state);
    }
    case 'delete_essay': {
      const { resolution } = await resolveReference(input, deps, state, slots.objectReference, ['essay']);
      if (resolution.status !== 'resolved') {
        return clarification(
          ['想删除哪一篇作文？'],
          '想删除哪一篇作文？请告诉我标题。删除会使依赖它的分析记忆失效。',
          state,
          resolution.status === 'ambiguous'
            ? { candidates: resolution.candidates.map((object) => ({ type: object.type, id: object.id, title: object.title, label: objectLabel(object) })) }
            : {},
        );
      }
      return requestConfirmation(input, state, deps, now, {
        type: 'delete_essay',
        targetId: resolution.object.id,
        targetLabel: resolution.object.title,
      }, `要删除作文《${resolution.object.title}》吗？它的稿件与报告会一并删除，依赖的分析记忆将失效。回复“确认”删除，或“取消”。`);
    }
    case 'clear_profile':
      return requestConfirmation(input, state, deps, now, {
        type: 'clear_profile',
        targetLabel: '全部学习档案',
      }, '要清空全部学习档案吗？这会删除你的作文、稿件、报告和学习记忆，属于高风险操作。回复“确认”继续，或“取消”。');
    case 'save_draft': {
      const build = buildGradingInput(input, slots, memories, null);
      if (build.missing.length > 0 || !build.gradingInput) {
        return clarification(build.missing, '保存草稿还需要补齐以下信息：', state);
      }
      try {
        parseGradingInput(build.gradingInput);
      } catch {
        return clarification(['作文内容不符合保存要求。'], '作文内容不符合保存要求，请检查各字段长度。', state);
      }
      const saved = await deps.savePrivateDraft(input.userId, build.gradingInput);
      return {
        kind: 'memory_result',
        message: `已把这篇保存为私人草稿（不会进入批改，也不会混入跨作文分析，除非你要求纳入）。对我说“提交批改”可继续评分。`,
        context: state.context,
        warning: state.warning,
        savedDraft: saved,
      };
    }
    case 'confirm':
    case 'cancel':
    default:
      return reply('当前没有等待确认的操作。', state);
  }
}
