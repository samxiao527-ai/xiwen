import { z } from 'zod';
import { parseJsonBody, PayloadTooLargeError } from '@/lib/api-security';
import { requireUser, UnauthorizedError } from '@/lib/auth';
import { RevisionMismatchError } from '@/lib/grading/persistence';
import { parseGradingInput } from '@/lib/grading/schema';
import { EssayNotFoundError, listPrivateDrafts, savePrivateDraft } from '@/lib/profile/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const user = await requireUser();
    const drafts = await listPrivateDrafts(createSupabaseAdminClient(), user.id);
    return Response.json({ drafts });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    return Response.json({ error: '暂时无法读取草稿，请稍后重试' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const raw = await parseJsonBody(request);
    const input = parseGradingInput(raw);
    const { essayId, revisionId } = await savePrivateDraft(createSupabaseAdminClient(), input, user.id);
    return Response.json({ essayId, revisionId });
  } catch (error) {
    if (error instanceof UnauthorizedError) return Response.json({ error: '请先登录' }, { status: 401 });
    if (error instanceof PayloadTooLargeError) return Response.json({ error: '作文内容过大，请删减后重试' }, { status: 413 });
    if (error instanceof EssayNotFoundError) return Response.json({ error: '作文不存在或无权访问' }, { status: 404 });
    if (error instanceof RevisionMismatchError) {
      return Response.json({ error: '修改稿不能改变原作文的卷别或级别，请新建一篇作文' }, { status: 400 });
    }
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message ?? '输入不完整' }, { status: 400 });
    }
    return Response.json({ error: '暂时无法保存草稿，请稍后重试' }, { status: 500 });
  }
}
