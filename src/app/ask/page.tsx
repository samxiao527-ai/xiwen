import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: '析文对话' };
export const dynamic = 'force-dynamic';

// 「继续答疑」入口：带上最近一次对话直达聊天工作区，旧消息完整保留。
export default async function AskPage() {
  const user = await requireUser();
  const supabase = await createSupabaseServerClient();
  const { data: conversation, error } = await supabase.from('conversations')
    .select('id').eq('user_id', user.id)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  redirect(conversation ? `/chat?c=${conversation.id}` : '/chat');
}
