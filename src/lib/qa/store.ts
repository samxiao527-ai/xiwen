import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { QaResult } from './schema';

export async function saveQaResult(input: {
  userId: string;
  conversationId?: string;
  question: string;
  clientRequestId?: string;
  result: Omit<QaResult, 'conversationId' | 'messageId'>;
}): Promise<{ conversationId: string; messageId: string }> {
  const admin = createSupabaseAdminClient();

  // client_request_id 去重：网络重试/重复点击直接重放已有答复，不重复写消息。
  if (input.clientRequestId) {
    const { data: existing } = await admin.from('messages')
      .select('id,conversation_id,created_at').eq('user_id', input.userId)
      .eq('client_request_id', input.clientRequestId).eq('role', 'user')
      .order('created_at', { ascending: true }).limit(1).maybeSingle();
    if (existing) {
      const { data: assistant } = await admin.from('messages')
        .select('id').eq('conversation_id', (existing as { conversation_id: string }).conversation_id)
        .eq('role', 'assistant')
        .gte('created_at', (existing as { created_at: string }).created_at)
        .order('created_at', { ascending: true }).limit(1).maybeSingle();
      if (assistant) {
        return {
          conversationId: (existing as { conversation_id: string }).conversation_id,
          messageId: (assistant as { id: string }).id,
        };
      }
    }
  }

  let conversationId = input.conversationId;
  if (!conversationId) {
    const { data, error } = await admin.from('conversations').insert({ user_id: input.userId, title: input.question.slice(0, 60) }).select('id').single();
    if (error) throw error;
    conversationId = data.id;
  } else {
    const { data, error } = await admin.from('conversations').select('id').eq('id', conversationId).eq('user_id', input.userId).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('对话不存在或无权访问');
  }
  if (!conversationId) throw new Error('未能创建对话');
  const { error: questionError } = await admin.from('messages').insert({
    conversation_id: conversationId,
    user_id: input.userId,
    role: 'user',
    content: input.question,
    kind: 'question',
    client_request_id: input.clientRequestId ?? null,
  });
  if (questionError) throw questionError;
  const result = input.result;
  const content = result.kind === 'refusal' ? result.message : result.claims.map((claim) => claim.text).join('\n\n');
  const { data, error } = await admin.from('messages').insert({
    conversation_id: conversationId,
    user_id: input.userId,
    role: 'assistant',
    content,
    kind: result.kind === 'refusal' ? 'refusal' : result.paragraphFeedback ? 'paragraph_feedback' : 'answer',
    citations: result.claims.flatMap((claim) => claim.citations),
    paragraph_feedback: result.paragraphFeedback ?? null,
  }).select('id').single();
  if (error) throw error;
  return { conversationId, messageId: data.id };
}
