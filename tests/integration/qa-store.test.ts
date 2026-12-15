import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { saveQaResult } from '@/lib/qa/store';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
let admin: SupabaseClient;
let userId: string;

describe.skipIf(!enabled)('段落点评持久化', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const { data, error } = await admin.auth.admin.createUser({ email: `qa-store-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (error) throw error;
    userId = data.user.id;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it('保存并重新读取 paragraphFeedback', async () => {
    const saved = await saveQaResult({
      userId,
      question: '请点评我的段落',
      result: {
        kind: 'answer', message: '', claims: [],
        paragraphFeedback: { strength: '识别手法准确', issues: ['意义评价不足'], nextStep: '补写读者反应。' },
      },
    });
    expect(saved.messageId).toBeTruthy();
    const { data, error } = await admin.from('messages').select('paragraph_feedback').eq('id', saved.messageId).single();
    expect(error).toBeNull();
    expect(data?.paragraph_feedback).toMatchObject({ strength: '识别手法准确', issues: ['意义评价不足'] });
  });

  it('旧答疑消息在新增列后保持兼容', async () => {
    const saved = await saveQaResult({
      userId,
      question: '作者意图应该怎么写进分析段落？',
      result: {
        kind: 'answer', message: '', claims: [],
        paragraphFeedback: { strength: '结构清楚', issues: ['证据不足'], nextStep: '补充文本证据。' },
      },
    });
    const { data, error } = await admin.from('messages')
      .select('kind, role, structured_content, client_request_id, paragraph_feedback')
      .eq('conversation_id', saved.conversationId).order('created_at');
    expect(error).toBeNull();
    expect(data!.map((message) => message.kind)).toEqual(['question', 'paragraph_feedback']);
    expect(data!.every((message) => message.structured_content === null && message.client_request_id === null)).toBe(true);
  });
});
