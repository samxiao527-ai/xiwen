import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
// 历史对话与反思读取只使用本人所有权过滤，不依赖新报告生成权限。
import {
  reportReflectionMessageSchema,
  storedReflectionRequestSchema,
  type ChatAttachmentInput,
  type ChatContext,
  type ChatDecision,
  type ReportReflectionTarget,
} from './schema';

export class ConversationNotFoundError extends Error {
  constructor() {
    super('对话不存在或无权访问');
    this.name = 'ConversationNotFoundError';
  }
}

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  context: unknown;
  created_at: string;
  updated_at: string;
}

export function normalizeChatContext(raw: unknown): ChatContext {
  const value = (raw ?? {}) as Partial<ChatContext>;
  return {
    currentObject: value.currentObject ?? null,
    pendingConfirmation: value.pendingConfirmation ?? null,
    pendingScope: value.pendingScope ?? null,
  };
}

export async function getOrCreateConversation(
  admin: SupabaseClient,
  userId: string,
  conversationId: string | undefined,
  title: string,
  contextObject?: { type: 'essay' | 'report'; id: string },
): Promise<{ id: string; context: ChatContext }> {
  if (conversationId) {
    const { data, error } = await admin.from('conversations')
      .select('id,context').eq('id', conversationId).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!data) throw new ConversationNotFoundError();
    return { id: (data as ConversationRow).id, context: normalizeChatContext((data as ConversationRow).context) };
  }
  // 新会话才允许播种，且必须重新校验对象归属：不属于当前用户的对象直接忽略，
  // 客户端无法借此把上下文指向他人数据，也无法覆盖已有会话的上下文。
  let currentObject: ChatContext['currentObject'] = null;
  if (contextObject) {
    currentObject = await resolveOwnedObject(admin, userId, contextObject);
  }
  const { data, error } = await admin.from('conversations')
    .insert({
      user_id: userId,
      title: title.slice(0, 60),
      context: { currentObject, pendingConfirmation: null, pendingScope: null },
    })
    .select('id,context').single();
  if (error) throw error;
  const row = data as ConversationRow;
  return { id: row.id, context: normalizeChatContext(row.context) };
}

async function resolveOwnedObject(
  admin: SupabaseClient,
  userId: string,
  object: { type: 'essay' | 'report'; id: string },
): Promise<ChatContext['currentObject']> {
  const at = new Date().toISOString();
  if (object.type === 'essay') {
    const { data, error } = await admin.from('essays')
      .select('id,title').eq('id', object.id).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as { id: string; title: string };
    return { type: 'essay', id: row.id, title: row.title, at };
  }
  const { data, error } = await admin.from('reports')
    .select('id,created_at,essay_revisions!inner(essays!inner(title))')
    .eq('id', object.id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as { id: string; created_at: string; essay_revisions: { essays: { title: string } | null } };
  return { type: 'report', id: row.id, title: row.essay_revisions.essays?.title ?? '历史报告', at: row.created_at ?? at };
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  kind: string;
  citations: unknown[];
  attachments?: Array<{ filename: string }>;
  structuredContent: unknown;
  paragraphFeedback: unknown;
  createdAt: string;
}

function mapMessage(row: Record<string, unknown>): StoredMessage {
  return {
    id: row.id as string,
    conversationId: row.conversation_id as string,
    role: row.role as 'user' | 'assistant',
    content: row.content as string,
    kind: row.kind as string,
    citations: (row.citations ?? []) as unknown[],
    structuredContent: row.structured_content ?? null,
    paragraphFeedback: row.paragraph_feedback ?? null,
    createdAt: row.created_at as string,
  };
}

export async function loadRecentMessages(
  admin: SupabaseClient,
  conversationId: string,
  limit = 6,
): Promise<Array<{ role: string; content: string }>> {
  const { data, error } = await admin.from('messages')
    .select('role,content').eq('conversation_id', conversationId)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return ((data ?? []) as Array<{ role: string; content: string }>).reverse();
}

// 附件 OCR 文本只随当次请求传入；加载本会话最近的附件文本，
// 让“SL P1”“能多少分”这类后续轮次仍能拿到作文内容。
export async function loadRecentAttachments(
  admin: SupabaseClient,
  conversationId: string,
  limit = 4,
): Promise<Array<{ filename: string; mimeType: string; sizeBytes: number; text?: string }>> {
  const { data, error } = await admin.from('attachments')
    .select('filename,mime_type,size_bytes,extracted_text')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return ((data ?? []) as Array<{ filename: string; mime_type: string; size_bytes: number; extracted_text: string | null }>)
    .reverse()
    .map((row) => ({
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      text: row.extracted_text ?? undefined,
    }));
}

async function findAssistantReply(
  admin: SupabaseClient,
  conversationId: string,
  after: string,
): Promise<StoredMessage | null> {
  const { data, error } = await admin.from('messages')
    .select('*').eq('conversation_id', conversationId).eq('role', 'assistant')
    .gte('created_at', after)
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (error) throw error;
  return data ? mapMessage(data as Record<string, unknown>) : null;
}

async function findReflectionAssistantReply(
  admin: SupabaseClient,
  conversationId: string,
  userMessageId: string,
): Promise<StoredMessage | null> {
  const { data, error } = await admin.from('messages')
    .select('*').eq('conversation_id', conversationId).eq('role', 'assistant')
    .filter('structured_content->reflection->>userMessageId', 'eq', userMessageId)
    .limit(1).maybeSingle();
  if (error) throw error;
  return data ? mapMessage(data as Record<string, unknown>) : null;
}

export async function findConversationIdByClientRequest(
  admin: SupabaseClient,
  userId: string,
  clientRequestId: string,
): Promise<string | null> {
  // 响应丢失场景：客户端重试可能仍不持有 conversationId（首请求创建了新会话）。
  // 按用户 + request id 找到原会话，重放已有答复，避免在新会话里重复执行。
  const { data, error } = await admin.from('messages')
    .select('conversation_id').eq('user_id', userId)
    .eq('client_request_id', clientRequestId).eq('role', 'user')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data ? ((data as { conversation_id: string }).conversation_id) : null;
}

export async function findReplay(
  admin: SupabaseClient,
  conversationId: string,
  clientRequestId: string,
): Promise<{ userMessage: StoredMessage; assistantMessage: StoredMessage } | null> {
  const { data, error } = await admin.from('messages')
    .select('*').eq('conversation_id', conversationId)
    .eq('client_request_id', clientRequestId).eq('role', 'user')
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const userMessage = mapMessage(data as Record<string, unknown>);
  const storedReflection = storedReflectionRequestSchema.safeParse(userMessage.structuredContent);
  const assistantMessage = storedReflection.success
    ? await findReflectionAssistantReply(admin, conversationId, userMessage.id)
    : await findAssistantReply(admin, conversationId, userMessage.createdAt);
  if (!assistantMessage) return null;
  if (storedReflection.success) {
    const metadata = reportReflectionMessageSchema.safeParse(
      (assistantMessage.structuredContent as { reflection?: unknown } | null)?.reflection,
    );
    if (!metadata.success
      || metadata.data.reportId !== storedReflection.data.contextObject.id
      || metadata.data.responseIndex !== storedReflection.data.reflection.responseIndex
      || metadata.data.anchorId !== (storedReflection.data.reflection.anchorId ?? null)
      || metadata.data.userMessageId !== userMessage.id) return null;
  }
  return { userMessage, assistantMessage };
}

function assistantPayload(decision: ChatDecision): { qa?: { kind?: string; paragraphFeedback?: unknown; claims?: Array<{ citations?: unknown[] }> } } {
  return (decision as { structured?: { qa?: { kind?: string; paragraphFeedback?: unknown; claims?: Array<{ citations?: unknown[] }> } } }).structured ?? {};
}

function assistantKind(decision: ChatDecision): string {
  const structured = assistantPayload(decision);
  if (structured.qa?.kind === 'refusal') return 'refusal';
  if (structured.qa?.paragraphFeedback) return 'paragraph_feedback';
  return 'answer';
}

function decisionPayload(decision: ChatDecision): Record<string, unknown> {
  // 保留 context：客户端重放（去重响应）与后续确认流程依赖本次的上下文快照。
  const payload = { ...(decision as unknown as Record<string, unknown>) };
  delete payload.message;
  delete payload.warning;
  return payload;
}

export async function saveChatTurn(
  admin: SupabaseClient,
  input: {
    userId: string;
    conversationId: string;
    content: string;
    clientRequestId?: string;
    attachments?: ChatAttachmentInput[];
    decision: ChatDecision;
    reflection?: ReportReflectionTarget;
  },
): Promise<{ userMessageId: string; assistantMessageId: string; replayed: boolean }> {
  if (input.clientRequestId) {
    const replay = await findReplay(admin, input.conversationId, input.clientRequestId);
    if (replay) {
      return { userMessageId: replay.userMessage.id, assistantMessageId: replay.assistantMessage.id, replayed: true };
    }
  }

  const { data: userMessage, error: userError } = await admin.from('messages').insert({
    conversation_id: input.conversationId,
    user_id: input.userId,
    role: 'user',
    content: input.content,
    kind: 'question',
    client_request_id: input.clientRequestId ?? null,
    ...(input.reflection ? {
      structured_content: {
        contextObject: { type: 'report', id: input.reflection.reportId },
        reflection: {
          responseIndex: input.reflection.responseIndex,
          ...(input.reflection.anchorId === null ? {} : { anchorId: input.reflection.anchorId }),
        },
      },
    } : {}),
  }).select('id').single();
  if (userError) throw userError;

  for (const attachment of input.attachments ?? []) {
    const { error: attachmentError } = await admin.from('attachments').insert({
      user_id: input.userId,
      message_id: userMessage.id as string,
      conversation_id: input.conversationId,
      filename: attachment.filename,
      mime_type: attachment.mimeType,
      size_bytes: attachment.sizeBytes,
      extracted_text: attachment.text ?? null,
      status: 'ready',
    });
    if (attachmentError) throw attachmentError;
  }

  const structured = assistantPayload(input.decision);
  const storedDecision = decisionPayload(input.decision);
  const { data: assistantMessage, error: assistantError } = await admin.from('messages').insert({
    conversation_id: input.conversationId,
    user_id: input.userId,
    role: 'assistant',
    content: input.decision.message,
    kind: assistantKind(input.decision),
    citations: structured.qa?.claims?.flatMap((claim) => claim.citations ?? []) ?? [],
    structured_content: input.reflection ? {
      ...storedDecision,
      reflection: { ...input.reflection, userMessageId: userMessage.id as string },
    } : storedDecision,
    paragraph_feedback: structured.qa?.paragraphFeedback ?? null,
  }).select('id').single();
  if (assistantError) throw assistantError;

  const { error: contextError } = await admin.from('conversations')
    .update({ context: input.decision.context, updated_at: new Date().toISOString() })
    .eq('id', input.conversationId).eq('user_id', input.userId);
  if (contextError) throw contextError;

  return {
    userMessageId: userMessage.id as string,
    assistantMessageId: assistantMessage.id as string,
    replayed: false,
  };
}

export async function listConversations(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin.from('conversations')
    .select('id,title,created_at,updated_at').eq('user_id', userId)
    .order('updated_at', { ascending: false }).limit(50);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; title: string; created_at: string; updated_at: string }>)
    .map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at }));
}

export async function getConversationDetail(admin: SupabaseClient, userId: string, conversationId: string) {
  const { data, error } = await admin.from('conversations')
    .select('*').eq('id', conversationId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new ConversationNotFoundError();
  const conversation = data as ConversationRow;
  const { data: messages, error: messagesError } = await admin.from('messages')
    .select('*').eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (messagesError) throw messagesError;
  // 历史消息带回附件文件名：附件单独存表，按会话联查后归并到对应消息。
  const { data: attachmentRows, error: attachmentsError } = await admin.from('attachments')
    .select('message_id,filename').eq('conversation_id', conversationId);
  if (attachmentsError) throw attachmentsError;
  const attachmentsByMessage = new Map<string, Array<{ filename: string }>>();
  for (const row of (attachmentRows ?? []) as Array<{ message_id: string; filename: string }>) {
    const list = attachmentsByMessage.get(row.message_id) ?? [];
    list.push({ filename: row.filename });
    attachmentsByMessage.set(row.message_id, list);
  }
  return {
    conversation: {
      id: conversation.id,
      title: conversation.title,
      context: normalizeChatContext(conversation.context),
      createdAt: conversation.created_at,
      updatedAt: conversation.updated_at,
    },
    messages: ((messages ?? []) as Array<Record<string, unknown>>).map((row) => {
      const mapped = mapMessage(row);
      const attachments = attachmentsByMessage.get(mapped.id);
      return attachments?.length ? { ...mapped, attachments } : mapped;
    }),
  };
}


export interface ReportReflectionTurn {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  reportId: string;
  responseIndex: number;
  anchorId: string | null;
  question: string;
  answer: string;
  createdAt: string;
}

const CONVERSATION_PAGE_SIZE = 500;
const CONVERSATION_ID_BATCH_SIZE = 200;
const ASSISTANT_PAGE_SIZE = 500;
const USER_MESSAGE_ID_BATCH_SIZE = 200;

// 调用方必须先完成报告授权。单报告与 Portfolio 共用同一套配对校验，
// 所有查询稳定排序并按量分页/分批，避免 PostgREST max_rows 与超长 IN；不按报告逐条查询。
export async function listReflectionTurnsForAuthorizedReports(
  admin: SupabaseClient,
  userId: string,
  reportIds: Iterable<string>,
): Promise<ReportReflectionTurn[]> {
  const authorizedReportIds = new Set(reportIds);
  if (authorizedReportIds.size === 0) return [];
  const conversationIds: string[] = [];
  for (let offset = 0; ; offset += CONVERSATION_PAGE_SIZE) {
    const { data, error } = await admin.from('conversations')
      .select('id').eq('user_id', userId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(offset, offset + CONVERSATION_PAGE_SIZE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ id: string }>;
    conversationIds.push(...rows.map((row) => row.id));
    if (rows.length < CONVERSATION_PAGE_SIZE) break;
  }
  if (conversationIds.length === 0) return [];

  const assistantRows: Array<Record<string, unknown>> = [];
  for (let conversationOffset = 0; conversationOffset < conversationIds.length;
    conversationOffset += CONVERSATION_ID_BATCH_SIZE) {
    const conversationBatch = conversationIds.slice(
      conversationOffset, conversationOffset + CONVERSATION_ID_BATCH_SIZE,
    );
    for (let offset = 0; ; offset += ASSISTANT_PAGE_SIZE) {
      const { data, error } = await admin.from('messages')
        .select('*').eq('user_id', userId).eq('role', 'assistant')
        .in('conversation_id', conversationBatch)
        .in('structured_content->reflection->>reportId', [...authorizedReportIds])
        .order('created_at', { ascending: true }).order('id', { ascending: true })
        .range(offset, offset + ASSISTANT_PAGE_SIZE - 1);
      if (error) throw error;
      const rows = ((data ?? []) as Array<Record<string, unknown>>);
      assistantRows.push(...rows);
      if (rows.length < ASSISTANT_PAGE_SIZE) break;
    }
  }
  // 会话分批后恢复全局时间顺序；同一时刻用 UUID 确定次序。
  assistantRows.sort((left, right) =>
    Date.parse(left.created_at as string) - Date.parse(right.created_at as string)
    || (left.id as string).localeCompare(right.id as string));
  const candidates = assistantRows.flatMap((row) => {
    const assistant = mapMessage(row);
    const parsed = reportReflectionMessageSchema.safeParse(
      (assistant.structuredContent as { reflection?: unknown } | null)?.reflection,
    );
    if (!parsed.success || !authorizedReportIds.has(parsed.data.reportId) || row.user_id !== userId) return [];
    return [{ assistant, metadata: parsed.data, ownerId: row.user_id }];
  });
  if (candidates.length === 0) return [];

  const userMessageIds = [...new Set(candidates.map((candidate) => candidate.metadata.userMessageId))];
  const usersById = new Map<string, Record<string, unknown>>();
  for (let offset = 0; offset < userMessageIds.length; offset += USER_MESSAGE_ID_BATCH_SIZE) {
    const idBatch = userMessageIds.slice(offset, offset + USER_MESSAGE_ID_BATCH_SIZE);
    const { data, error } = await admin.from('messages')
      .select('*').in('id', idBatch).eq('user_id', userId).eq('role', 'user')
      .order('id', { ascending: true });
    if (error) throw error;
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      usersById.set(row.id as string, row);
    }
  }

  return candidates.flatMap(({ assistant, metadata, ownerId }) => {
    const userRow = usersById.get(metadata.userMessageId);
    if (!userRow || userRow.user_id !== userId || userRow.user_id !== ownerId) return [];
    const user = mapMessage(userRow);
    if (user.role !== 'user' || user.conversationId !== assistant.conversationId) return [];
    const storedRequest = storedReflectionRequestSchema.safeParse(user.structuredContent);
    if (!storedRequest.success
      || storedRequest.data.contextObject.id !== metadata.reportId
      || storedRequest.data.reflection.responseIndex !== metadata.responseIndex
      || (storedRequest.data.reflection.anchorId ?? null) !== metadata.anchorId) return [];
    return [{
      conversationId: assistant.conversationId,
      userMessageId: user.id,
      assistantMessageId: assistant.id,
      reportId: metadata.reportId,
      responseIndex: metadata.responseIndex,
      anchorId: metadata.anchorId,
      question: user.content,
      answer: assistant.content,
      createdAt: assistant.createdAt,
    }];
  });
}

export async function listReportReflectionTurns(
  admin: SupabaseClient,
  userId: string,
  reportId: string,
): Promise<ReportReflectionTurn[]> {
  // 单报告入口每次校验本人所有权；撤销生成权限不影响既有反思读取。
  const { data, error } = await admin.from('reports').select('id')
    .eq('id', reportId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) return [];
  return listReflectionTurnsForAuthorizedReports(admin, userId, [reportId]);
}
