import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { generateChatIntent } from '@/lib/ai';
import { confirmationIntent, coordinateChat, carryGradingSlotsFromHistory, isCapabilityIntroRequest } from '@/lib/chat/coordinator';
import { buildChatIntentPrompt } from '@/lib/chat/prompt';
import { chatRequestSchema, storedReflectionRequestSchema, type ChatDecision, type ChatRequest, type ReportReflectionTarget } from '@/lib/chat/schema';
import { findConversationIdByClientRequest, findReplay, getOrCreateConversation, loadRecentAttachments, loadRecentMessages, saveChatTurn, ConversationNotFoundError, type StoredMessage } from '@/lib/chat/service';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { buildWorkspaceResponse } from '@/lib/grading/report-workspace';
import { PilotReportAccessError } from '@/lib/access/pilot';
import { tryListMemories } from '@/lib/memory/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { serverErrorMetadata } from '@/lib/ui-errors';
import { assertFreeQaAccess } from '@/lib/qa/access';
import { qaInputSchema, type QaResult } from '@/lib/qa/schema';
import { answerQuestion, modelUsage } from '@/lib/qa/service';
import { fetchRubricChunks, retrieveKnowledge } from '@/lib/knowledge/retrieval';
import { generateQaCandidate } from '@/lib/qa/generate';
import { beginUsageCall, commitFreeQaUsage, recordUsageCost, releaseFreeQaReservation, reserveFreeQa, safelyReleaseFreeQaReservation } from '@/lib/usage/service';
import { FreeQaDeniedError, type FreeQaReservation } from '@/lib/usage/types';
import { CHAT_NDJSON_MEDIA_TYPE, type ChatEventSink } from '@/lib/chat/events';
import { createChatEventResponse } from '@/lib/chat/stream';
import { attachReplyTrace, createReplyTraceRecorder } from '@/lib/chat/reply-trace';
import { withTokenUsageAccount } from '@/lib/token-usage/context';

export const maxDuration = 300;

class ReservationInProgressError extends Error {}

class ReflectionRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'ReflectionRequestError';
  }
}

function assertReflectionReplay(body: ChatRequest, userMessage: StoredMessage, reportId: string): void {
  const stored = storedReflectionRequestSchema.safeParse(userMessage.structuredContent);
  if (!stored.success
    || userMessage.content !== body.content
    || stored.data.contextObject.id !== reportId
    || stored.data.reflection.responseIndex !== body.reflection?.responseIndex
    || (stored.data.reflection.anchorId ?? null) !== (body.reflection?.anchorId ?? null)) {
    throw new ReflectionRequestError(409, 'client_request_conflict', '相同请求标识已用于不同的反思请求');
  }
}

async function executeReportReflection(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  body: ChatRequest,
  emit: ChatEventSink,
): Promise<Response> {
  if (!body.reflection || body.contextObject?.type !== 'report' || !body.clientRequestId) {
    throw new ReflectionRequestError(400, 'invalid_reflection', '反思请求不完整');
  }
  const reflection = body.reflection;
  const contextObject = body.contextObject;
  const clientRequestId = body.clientRequestId;
  const reportId = contextObject.id;

  // 即使客户端带了 conversationId，也先按用户 + request id 恢复原会话。
  const recoveredConversationId = await findConversationIdByClientRequest(admin, userId, clientRequestId);
  if (recoveredConversationId && body.conversationId && recoveredConversationId !== body.conversationId) {
    throw new ReflectionRequestError(409, 'client_request_conflict', '请求标识已绑定另一会话');
  }
  if (recoveredConversationId) {
    const replay = await findReplay(admin, recoveredConversationId, clientRequestId);
    if (replay) {
      assertReflectionReplay(body, replay.userMessage, reportId);
      return Response.json({
        conversationId: recoveredConversationId,
        userMessageId: replay.userMessage.id,
        assistantMessageId: replay.assistantMessage.id,
        replayed: true,
        decision: replay.assistantMessage.structuredContent ?? null,
        message: replay.assistantMessage.content,
        warning: null,
      });
    }
    // 没有完整答复时不属于重放：仍须重新授权并验证当前报告。
  }

  // 历史反思只校验本人所有权，所有语义校验必须先于会话和消息写入。
  const detail = await getOwnedReportDetail(admin, userId, reportId);
  if (!detail) throw new ReflectionRequestError(404, 'report_not_found', '报告不存在或无权访问');
  if (detail.status !== 'complete' || !detail.report || !detail.gradingInput) {
    throw new ReflectionRequestError(400, 'report_not_ready', '报告完成后才能开始反思');
  }
  if (detail.gradingInput.assessmentType !== 'paper1' || detail.report.assessmentType !== 'paper1') {
    throw new ReflectionRequestError(400, 'not_paper1', '只有 Paper 1 报告支持应答反思');
  }
  const inputResponse = detail.gradingInput.responses[reflection.responseIndex];
  const reportResponse = detail.report.responses.find((response) => response.responseIndex === reflection.responseIndex);
  if (!inputResponse || !reportResponse) {
    throw new ReflectionRequestError(404, 'response_not_found', '报告应答不存在');
  }
  const workspace = buildWorkspaceResponse(detail.report, detail.gradingInput, reflection.responseIndex);
  const anchor = reflection.anchorId === undefined
    ? null
    : [...workspace.evidence, ...workspace.suggestions].find((item) => item.id === reflection.anchorId) ?? null;
  if (reflection.anchorId !== undefined && !anchor) {
    throw new ReflectionRequestError(404, 'anchor_not_found', '报告锚点不存在');
  }
  const reflectionTarget: ReportReflectionTarget = {
    reportId,
    responseIndex: reflection.responseIndex,
    anchorId: anchor?.id ?? null,
  };

  const conversation = await getOrCreateConversation(
    admin, userId, recoveredConversationId ?? body.conversationId, body.content, contextObject,
  );
  if (conversation.context.currentObject?.type !== 'report' || conversation.context.currentObject.id !== reportId) {
    throw new ReflectionRequestError(409, 'conversation_context_conflict', '反思请求与当前会话的报告上下文不一致');
  }
  if (recoveredConversationId) {
    throw new ReflectionRequestError(409, 'client_request_conflict', '相同请求尚未形成可重放的完整答复');
  }

  await emit({ type: 'status', stage: 'understanding', state: 'started' });
  await emit({ type: 'status', stage: 'understanding', state: 'completed' });
  const result = await answerQuestion({
    userId,
    conversationId: conversation.id,
    question: body.content,
    clientRequestId,
    reportReflectionContext: {
      sourceText: inputResponse.sourceText,
      guidingQuestion: inputResponse.guidingQuestion,
      content: inputResponse.content,
      ...(anchor?.kind === 'evidence' ? { criterion: anchor.criterion } : {}),
      ...(anchor?.kind === 'suggestion' ? { suggestion: anchor.suggestion } : {}),
    },
  }, {
    retrieve: retrieveKnowledge,
    fetchRubricChunks,
    generate: generateQaCandidate,
    save: async (saveInput) => ({ conversationId: saveInput.conversationId ?? '', messageId: '' }),
  }, {
    onStage: async (stage, state) => {
      await emit({ type: 'status', stage, state });
    },
  });
  const decision: ChatDecision = {
    kind: 'reply',
    message: result.kind === 'refusal'
      ? result.message
      : result.claims.map((claim) => claim.text).join('\n\n'),
    context: conversation.context,
    structured: {
      qa: { kind: result.kind, claims: result.claims },
    },
  };
  const saved = await saveChatTurn(admin, {
    userId,
    conversationId: conversation.id,
    content: body.content,
    clientRequestId,
    attachments: [],
    decision,
    reflection: reflectionTarget,
  });
  return Response.json({
    conversationId: conversation.id,
    userMessageId: saved.userMessageId,
    assistantMessageId: saved.assistantMessageId,
    replayed: saved.replayed,
    decision: { ...decision, reflection: { ...reflectionTarget, userMessageId: saved.userMessageId } },
    message: decision.message,
    warning: null,
  });
}

async function executeChatRequest(request: Request, rawEmit: ChatEventSink): Promise<Response> {
  const admin = createSupabaseAdminClient();
  let reservation: FreeQaReservation | null = null;
  // 记录真实状态事件的起止时间，随最终答疑消息保存，供回复区展示可回看的思考过程。
  const trace = createReplyTraceRecorder();
  const emit: ChatEventSink = async (event) => {
    if (event.type === 'status') trace.record(event);
    await rawEmit(event);
  };
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const body = chatRequestSchema.parse(raw);
    // 显式 Paper 1 反思子模式：在通用意图识别、记忆与免费配额之前分流。
    if (body.reflection) return await withTokenUsageAccount(user.id, () => executeReportReflection(admin, user.id, body, emit));
    let conversationId = body.conversationId;
    if (!conversationId && body.clientRequestId) {
      conversationId = (await findConversationIdByClientRequest(admin, user.id, body.clientRequestId)) ?? undefined;
    }
    const titleSeed = body.content || body.attachments?.[0]?.filename || '新对话';
    const conversation = await getOrCreateConversation(admin, user.id, conversationId, titleSeed, body.contextObject);

    if (body.clientRequestId) {
      const replay = await findReplay(admin, conversation.id, body.clientRequestId);
      if (replay) {
        return Response.json({
          conversationId: conversation.id,
          userMessageId: replay.userMessage.id,
          assistantMessageId: replay.assistantMessage.id,
          replayed: true,
          decision: replay.assistantMessage.structuredContent ?? null,
          message: replay.assistantMessage.content,
          warning: null,
        });
      }
    }

    const memories = await tryListMemories(user.id);
    const recentMessages = await loadRecentMessages(admin, conversation.id);
    // 本轮没有新附件时，带上本会话最近附件的 OCR 文本，供意图识别与批改使用。
    const attachments = body.attachments?.length
      ? body.attachments
      : await loadRecentAttachments(admin, conversation.id);
    await emit({ type: 'status', stage: 'understanding', state: 'started' });
    const hasPending = Boolean(conversation.context.pendingConfirmation || conversation.context.pendingScope);
    let candidate: unknown = { demands: [] };
    if (isCapabilityIntroRequest(body.content)) {
      candidate = { demands: [{ task: 'capability_intro', slots: {} }] };
    } else if (!hasPending || !confirmationIntent(body.content)) {
      try {
        candidate = await withTokenUsageAccount(user.id, () => generateChatIntent(buildChatIntentPrompt({
          message: body.content,
          attachments,
          memories: memories.memories,
          recentMessages,
          currentObject: conversation.context.currentObject,
        })));
      } catch (error) {
        console.warn('[chat] 意图识别失败，降级为通用答疑', serverErrorMetadata(error));
        candidate = { demands: [{ task: 'qa', slots: { questionText: body.content } }] };
      }
    }
    await emit({ type: 'status', stage: 'understanding', state: 'completed' });
    candidate = carryGradingSlotsFromHistory(candidate, await loadRecentMessages(admin, conversation.id, 30));

    const decision = await withTokenUsageAccount(user.id, () => coordinateChat({
      userId: user.id,
      message: body.content,
      candidate,
      context: conversation.context,
      conversationId: conversation.id,
      attachments,
      clientRequestId: body.clientRequestId,
      confirmation: body.confirmation,
      memories: memories.memories,
      memoryWarning: memories.warning,
    }, {
      answerQuestion: async (input) => {
        if (body.attachments?.length) {
          throw new FreeQaDeniedError('requires_report', '附件批改和逐段反馈需要生成详细报告。');
        }
        // 权限边界只信任用户原始输入，不信任意图模型改写出的 questionText。
        const rawQaInput = {
          userId: user.id,
          conversationId: conversation.id,
          question: body.content,
          clientRequestId: body.clientRequestId,
          ...(input.retrievalPlan ? { retrievalPlan: input.retrievalPlan } : {}),
        };
        const validated = qaInputSchema.parse(rawQaInput);
        // 报告内追问：reportContext 由协调器在权益校验后装配；不占用免费答疑配额，也不受免费输出护栏限制。
        if (input.reportContext) {
          return answerQuestion({ ...validated, reportContext: input.reportContext }, {
            retrieve: retrieveKnowledge,
            fetchRubricChunks,
            generate: generateQaCandidate,
            save: async (saveInput) => ({ conversationId: saveInput.conversationId ?? '', messageId: '' }),
          }, {
            onStage: async (stage, state) => {
              await emit({ type: 'status', stage, state });
            },
          });
        }
        assertFreeQaAccess(validated);
        reservation ??= await reserveFreeQa(user.id, body.clientRequestId ?? crypto.randomUUID());
        const current = reservation;
        if (current.status === 'committed') return current.result as QaResult;
        if (current.replayed) {
          reservation = null; // 202 仅告知等待，绝不能释放另一个请求正在使用的租约。
          throw new ReservationInProgressError();
        }
        const result = await answerQuestion(validated, {
          retrieve: retrieveKnowledge,
          fetchRubricChunks,
          generate: generateQaCandidate,
          save: async (saveInput) => ({ conversationId: saveInput.conversationId ?? '', messageId: '' }),
        }, {
          onStage: async (stage, state) => {
            await emit({ type: 'status', stage, state });
          },
          onProviderCallStart: async (call) => {
            await beginUsageCall({
              userId: user.id, reservationId: current.reservationId, attemptToken: current.attemptToken,
              providerCallId: call.providerCallId, kind: call.kind,
            });
          },
          onProviderUsage: async (usage) => {
            const priced = modelUsage(usage);
            await recordUsageCost({
              userId: user.id,
              reservationId: current.reservationId,
              attemptToken: current.attemptToken,
              providerCallId: usage.providerCallId,
              kind: usage.kind,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              costCny: priced.costCny,
              reason: usage.reason,
            });
          },
        });
        if (result.kind === 'refusal') {
          await releaseFreeQaReservation(current.reservationId, current.attemptToken, 'answer_refused');
        } else {
          await commitFreeQaUsage({
            reservationId: current.reservationId,
            attemptToken: current.attemptToken,
            result,
          });
        }
        reservation = null;
        return result;
      },
    }));

    const tracedDecision = attachReplyTrace(decision, trace.snapshot());
    const saved = await saveChatTurn(admin, {
      userId: user.id,
      conversationId: conversation.id,
      content: body.content,
      clientRequestId: body.clientRequestId,
      attachments: body.attachments ?? [],
      decision: tracedDecision,
    });

    return Response.json({
      conversationId: conversation.id,
      userMessageId: saved.userMessageId,
      assistantMessageId: saved.assistantMessageId,
      replayed: saved.replayed,
      decision: tracedDecision,
      message: tracedDecision.message,
      warning: tracedDecision.warning ?? null,
    });
  } catch (error) {
    if (reservation) await safelyReleaseFreeQaReservation(reservation, error instanceof Error ? error.message : 'request_failed');
    if (error instanceof ReservationInProgressError) {
      return Response.json({ error: '相同请求正在处理中，请稍后重试。', code: 'reservation_in_progress' }, { status: 202, headers: { 'Retry-After': '5' } });
    }
    if (error instanceof FreeQaDeniedError) {
      return Response.json({ error: error.message, code: error.code, sampleReportUrl: error.code === 'requires_report' ? '/sample-report' : undefined }, {
        status: error.status,
        headers: error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : undefined,
      });
    }
    if (error instanceof PilotReportAccessError) {
      return Response.json({ error: '当前账号未加入机构试点，无法生成新的详细报告；历史报告与答疑仍可使用。', code: error.code }, { status: error.status });
    }
    if (error instanceof ReflectionRequestError) {
      return Response.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '消息过大，请删减后重试' }, { status: 413 });
    if (error instanceof ConversationNotFoundError) return Response.json({ error: '对话不存在或无权访问' }, { status: 404 });
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    return Response.json({ error: '暂时无法回复，请稍后重试。你的输入已保留。' }, { status: 502 });
  }
}

export async function POST(request: Request) {
  if (request.headers.get('accept')?.includes(CHAT_NDJSON_MEDIA_TYPE)) {
    return createChatEventResponse((emit) => executeChatRequest(request, emit));
  }
  return executeChatRequest(request, async () => {});
}
