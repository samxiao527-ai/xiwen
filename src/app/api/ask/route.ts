import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { assertFreeQaAccess } from '@/lib/qa/access';
import { qaInputSchema, type QaResult } from '@/lib/qa/schema';
import { answerQuestion, modelUsage } from '@/lib/qa/service';
import { beginUsageCall, commitFreeQaUsage, recordUsageCost, releaseFreeQaReservation, reserveFreeQa, safelyReleaseFreeQaReservation } from '@/lib/usage/service';
import { FreeQaDeniedError, type FreeQaReservation } from '@/lib/usage/types';
import { withTokenUsageAccount } from '@/lib/token-usage/context';

export const maxDuration = 60;

export async function POST(request: Request) {
  let reservation: FreeQaReservation | null = null;
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request) as { conversationId?: string; question: string; paragraph?: string; clientRequestId?: string };
    const input = qaInputSchema.parse({ ...raw, userId: user.id });
    assertFreeQaAccess(input);
    reservation = await reserveFreeQa(user.id, input.clientRequestId ?? crypto.randomUUID());
    if (reservation.status === 'committed') {
      return Response.json(reservation.result as QaResult);
    }
    if (reservation.replayed) {
      return Response.json({ error: '相同请求正在处理中，请稍后重试。', code: 'reservation_in_progress' }, { status: 202, headers: { 'Retry-After': '5' } });
    }
    const current = reservation;
    const result = await withTokenUsageAccount(user.id, () => answerQuestion(input, undefined, {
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
    }));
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
    return Response.json(result);
  } catch (error) {
    if (reservation) await safelyReleaseFreeQaReservation(reservation, error instanceof Error ? error.message : 'request_failed');
    if (error instanceof FreeQaDeniedError) {
      return Response.json({ error: error.message, code: error.code, sampleReportUrl: error.code === 'requires_report' ? '/sample-report' : undefined }, {
        status: error.status,
        headers: error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : undefined,
      });
    }
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '问题或段落过大，请删减后重试' }, { status: 413 });
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    return Response.json({ error: '暂时无法完成答疑，请稍后重试。' }, { status: 502 });
  }
}
