import { z } from 'zod';
import { isoDateTimeSchema, MEMORY_CATEGORIES, type Memory, type MemoryWarning } from '@/lib/memory/schema';
import type { Task } from '@/lib/tasks/schema';
import { qaRetrievalPlanSchema } from '@/lib/qa/retrieval-plan';

// 八类首版任务 + 能力介绍；内部识别，不作为固定模式按钮展示。
export const CHAT_TASK_KINDS = [
  'grade_essay',
  'syllabus_fact',
  'qa',
  'paragraph_feedback',
  'revise_essay',
  'report_history',
  'cross_essay_analysis',
  'task_progress',
  'memory_manage',
  'conversation_manage',
  'capability_intro',
] as const;
export type ChatTaskKind = (typeof CHAT_TASK_KINDS)[number];

export const MEMORY_OPERATION_KINDS = ['list', 'add', 'update', 'delete'] as const;
export type MemoryOperationKind = (typeof MEMORY_OPERATION_KINDS)[number];

export const MANAGE_OPERATION_KINDS = [
  'list_conversations',
  'list_drafts',
  'delete_essay',
  'clear_profile',
  'save_draft',
  'confirm',
  'cancel',
] as const;
export type ManageOperationKind = (typeof MANAGE_OPERATION_KINDS)[number];

export const CONFIRMATION_TYPES = ['delete_memory', 'delete_essay', 'clear_profile'] as const;
export type ConfirmationType = (typeof CONFIRMATION_TYPES)[number];

// 模型只产出意图与槽位候选：schema 内没有分数、对象标识或确认口令，
// 未知字段一律被剥离，权限、缺项、追问、确认与分派全部由确定性代码完成。
export const chatDemandSlotsSchema = z.object({
  assessmentType: z.enum(['paper1', 'paper2']).nullish(),
  level: z.enum(['SL', 'HL']).nullish(),
  paper1Responses: z.array(z.object({
    sourceText: z.string().max(30_000).nullish(),
    guidingQuestion: z.string().max(2_000).nullish(),
    content: z.string().max(30_000).nullish(),
  })).max(2).nullish(),
  question: z.string().max(2_000).nullish(),
  works: z.array(z.string().max(200)).max(2).nullish(),
  content: z.string().max(30_000).nullish(),
  questionText: z.string().max(4_000).nullish(),
  // 仅 qa 需求填写：生成前是否需要检索、检索词、是否显式需要范文。
  retrieval: qaRetrievalPlanSchema.nullish(),
  paragraph: z.string().max(10_000).nullish(),
  days: z.number().int().min(1).max(366).nullish(),
  timeRange: z.object({ from: isoDateTimeSchema, to: isoDateTimeSchema }).nullish(),
  paperTypeFilter: z.enum(['paper1', 'paper2']).nullish(),
  worksFilter: z.array(z.string().max(200)).max(10).nullish(),
  limit: z.number().int().min(1).max(100).nullish(),
  includeSavedDrafts: z.boolean().nullish(),
  revisions: z.enum(['latest', 'all']).nullish(),
  memoryOperation: z.enum(MEMORY_OPERATION_KINDS).nullish(),
  memoryCategory: z.enum(MEMORY_CATEGORIES).nullish(),
  memoryContent: z.string().max(2_000).nullish(),
  manageOperation: z.enum(MANAGE_OPERATION_KINDS).nullish(),
  objectReference: z.string().max(200).nullish(),
  reportAction: z.enum(['list', 'export']).nullish(),
});
export type ChatDemandSlots = z.infer<typeof chatDemandSlotsSchema>;

export const chatDemandSchema = z.object({
  task: z.enum(CHAT_TASK_KINDS),
  slots: chatDemandSlotsSchema.default({}),
});
export type ChatDemand = z.infer<typeof chatDemandSchema>;

export const chatIntentCandidateSchema = z.object({
  demands: z.array(chatDemandSchema).min(1).max(4),
});
export type ChatIntentCandidate = z.infer<typeof chatIntentCandidateSchema>;

export function parseChatIntentCandidate(raw: unknown): ChatIntentCandidate {
  return chatIntentCandidateSchema.parse(raw);
}

export interface ObjectPointer {
  type: 'essay' | 'report' | 'task';
  id: string;
  title: string;
  at: string;
}

export interface PendingConfirmation {
  id: string;
  type: ConfirmationType;
  targetId?: string;
  targetLabel: string;
  createdAt: string;
  expiresAt: string;
}

export interface PendingScopeConfirmation {
  id: string;
  // 只保存相对请求（最近 N 天、筛选等）；绝对 timeRange 由用户明确要求时才保留。
  // Task 4 在任务创建时刻锚定快照，聊天层不得预解析成绝对窗口绕过锚点。
  request: Record<string, unknown>;
  // 服务端契约：确认清单圈定的稿件与锚点时间，原样传入分析任务，防止确认后新稿混入或缺失被顶替。
  revisionIds: string[];
  essayCount: number;
  asOf: string;
  createdAt: string;
  expiresAt: string;
}

export interface ChatContext {
  currentObject: ObjectPointer | null;
  pendingConfirmation: PendingConfirmation | null;
  pendingScope: PendingScopeConfirmation | null;
}

export function emptyChatContext(): ChatContext {
  return { currentObject: null, pendingConfirmation: null, pendingScope: null };
}

export interface SlotSuggestion {
  field: 'level';
  value: 'SL' | 'HL';
  source: 'memory';
}

interface DecisionBase {
  message: string;
  context: ChatContext;
  warning?: MemoryWarning | null;
  queued?: string[];
}

export interface ChatReplyDecision extends DecisionBase {
  kind: 'reply';
  structured?: Record<string, unknown>;
  steps?: Array<{ task: ChatTaskKind; message: string }>;
  suggestions?: SlotSuggestion[];
}

export interface ChatClarificationDecision extends DecisionBase {
  kind: 'clarification';
  missing: string[];
  candidates?: Array<{ type: string; id: string; title: string; label: string }>;
  suggestions?: SlotSuggestion[];
}

export interface ChatConfirmationDecision extends DecisionBase {
  kind: 'confirmation';
  confirmation: PendingConfirmation;
}

export interface ChatTaskCreatedDecision extends DecisionBase {
  kind: 'task_created';
  task: Task;
  reportId?: string;
  essayId?: string;
  suggestions?: SlotSuggestion[];
}

export interface ChatAnalysisScopeDecision extends DecisionBase {
  kind: 'analysis_scope';
  asOf: string;
  fromDate: string;
  toDate: string;
  essayCount: number;
  readingList: Array<{
    essayId: string;
    revisionId: string;
    revisionNumber: number;
    title: string;
    assessmentType: string;
    level: string;
    origin: string;
    savedAt: string;
  }>;
  singleEssay: boolean;
}

export interface ChatMemoryResultDecision extends DecisionBase {
  kind: 'memory_result';
  memories?: Memory[];
  memory?: Memory | null;
  savedDraft?: { essayId: string; revisionId: string };
}

export type ChatDecision =
  | ChatReplyDecision
  | ChatClarificationDecision
  | ChatConfirmationDecision
  | ChatTaskCreatedDecision
  | ChatAnalysisScopeDecision
  | ChatMemoryResultDecision;

export const chatAttachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().nonnegative().max(6 * 1024 * 1024),
  text: z.string().max(30_000).optional(),
});
export type ChatAttachmentInput = z.infer<typeof chatAttachmentSchema>;

export const reportReflectionSchema = z.object({
  responseIndex: z.number().int().min(0).max(1),
  anchorId: z.string().trim().min(1).max(200).optional(),
});
export type ReportReflectionInput = z.infer<typeof reportReflectionSchema>;

export const storedReflectionRequestSchema = z.object({
  contextObject: z.object({ type: z.literal('report'), id: z.string().uuid() }),
  reflection: reportReflectionSchema,
});
export const reportReflectionMessageSchema = z.object({
  reportId: z.string().uuid(),
  responseIndex: z.number().int().min(0).max(1),
  anchorId: z.string().trim().min(1).max(200).nullable(),
  userMessageId: z.string().uuid(),
});
export type ReportReflectionMetadata = z.infer<typeof reportReflectionMessageSchema>;
export type ReportReflectionTarget = Omit<ReportReflectionMetadata, 'userMessageId'>;

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  // 允许只发附件不传文字：正文与附件至少其一非空。
  content: z.string().trim().max(20_000, '消息过长').default(''),
  attachments: z.array(chatAttachmentSchema).max(4, '附件过多').optional(),
  clientRequestId: z.string().trim().min(1).max(200).optional(),
  confirmation: z.object({ id: z.string().min(1).max(100), accept: z.boolean() }).optional(),
  // 旧 ?revise= / ?report= 入口的最小上下文播种：只在创建新会话时生效，
  // 服务端按用户重新校验对象归属，且不能覆盖已有会话的上下文。
  contextObject: z.object({
    type: z.enum(['essay', 'report']),
    id: z.string().uuid(),
  }).optional(),
  reflection: reportReflectionSchema.optional(),
}).superRefine((value, ctx) => {
  if (!value.content && !(value.attachments?.length)) {
    ctx.addIssue({ code: 'custom', path: ['content'], message: '消息不能为空' });
  }
  if (!value.reflection) return;
  if (value.contextObject?.type !== 'report') {
    ctx.addIssue({ code: 'custom', path: ['contextObject'], message: '反思必须指向一份报告' });
  }
  if (!value.clientRequestId) {
    ctx.addIssue({ code: 'custom', path: ['clientRequestId'], message: '反思请求必须携带请求标识' });
  }
  if (value.attachments !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['attachments'], message: '反思请求不支持附件' });
  }
  if (value.confirmation !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['confirmation'], message: '反思请求不支持确认操作' });
  }
  if (value.content.length < 2 || value.content.length > 1_000) {
    ctx.addIssue({ code: 'custom', path: ['content'], message: '反思正文需为 2–1000 字' });
  }
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;
