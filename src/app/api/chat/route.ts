import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { generateChatIntent } from '@/lib/ai';
import { confirmationIntent, coordinateChat, isCapabilityIntroRequest } from '@/lib/chat/coordinator';
import { buildChatIntentPrompt } from '@/lib/chat/prompt';
import { chatRequestSchema } from '@/lib/chat/schema';
import { findConversationIdByClientRequest, findReplay, getOrCreateConversation, loadRecentMessages, saveChatTurn, ConversationNotFoundError } from '@/lib/chat/service';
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

export const maxDuration = 300;

class ReservationInProgressError extends Error {}

async function executeChatRequest(request: Request, emit: ChatEventSink): Promise<Response> {
  const admin = createSupabaseAdminClient();
  let reservation: FreeQaReservation | null = null;
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const body = chatRequestSchema.parse(raw);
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
    await emit({ type: 'status', stage: 'understanding', state: 'started' });
    const hasPending = Boolean(conversation.context.pendingConfirmation || conversation.context.pendingScope);
    let candidate: unknown = { demands: [] };
    if (isCapabilityIntroRequest(body.content)) {
      candidate = { demands: [{ task: 'capability_intro', slots: {} }] };
    } else if (!hasPending || !confirmationIntent(body.content)) {
      try {
        candidate = await generateChatIntent(buildChatIntentPrompt({
          message: body.content,
          attachments: body.attachments ?? [],
          memories: memories.memories,
          recentMessages,
          currentObject: conversation.context.currentObject,
        }));
      } catch (error) {
        console.warn('[chat] 意图识别失败，降级为通用答疑', serverErrorMetadata(error));
        candidate = { demands: [{ task: 'qa', slots: { questionText: body.content } }] };
      }
    }
    await emit({ type: 'status', stage: 'understanding', state: 'completed' });

    const decision = await coordinateChat({
      userId: user.id,
      message: body.content,
      candidate,
      context: conversation.context,
      conversationId: conversation.id,
      attachments: body.attachments ?? [],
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
        const rawQaInput = { userId: user.id, conversationId: conversation.id, question: body.content, clientRequestId: body.clientRequestId };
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
    });

    const saved = await saveChatTurn(admin, {
      userId: user.id,
      conversationId: conversation.id,
      content: body.content,
      clientRequestId: body.clientRequestId,
      attachments: body.attachments ?? [],
      decision,
    });

    return Response.json({
      conversationId: conversation.id,
      userMessageId: saved.userMessageId,
      assistantMessageId: saved.assistantMessageId,
      replayed: saved.replayed,
      decision,
      message: decision.message,
      warning: decision.warning ?? null,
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
