import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ConsentGate } from '@/components/consent-gate';
import { ChatWorkspace } from '@/components/chat/chat-workspace';
import type { ChatMessage } from '@/components/chat/message-list';
import type { ConversationSummary } from '@/components/chat/conversation-sidebar';
import { getCurrentUser } from '@/lib/auth';
import { AUTH_BYPASS_ERROR_PARAM, isAuthBypassHost } from '@/lib/auth-bypass';
import { parseGradingInput } from '@/lib/grading/schema';
import type { Citation } from '@/lib/knowledge/types';
import type { ChatContext } from '@/lib/chat/schema';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { normalizeStructuredContent } from '@/lib/chat/structured-content';

export const dynamic = 'force-dynamic';

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ auth?: string; revise?: string; report?: string; c?: string; new?: string }> }) {
  const [params, user, headerList] = await Promise.all([
    searchParams,
    getCurrentUser(),
    headers(),
  ]);
  const { auth, revise, report, c, new: fresh } = params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const currentPath = `/chat${query.size ? `?${query.toString()}` : ''}`;

  if (!user) {
    if (auth !== AUTH_BYPASS_ERROR_PARAM && isAuthBypassHost(headerList.get('host'))) {
      redirect(`/auth/dev-bypass?next=${encodeURIComponent(currentPath)}`);
    }
    redirect(`/login?auth=required&next=${encodeURIComponent(currentPath)}`);
  }

  const { conversations, conversationId, messages, context, draft } = await loadChatWorkspaceData(user.id, c, revise, report, fresh === '1');

  return (
    <main className="chat-shell" id="content" tabIndex={-1}>
      <ConsentGate />
      <ChatWorkspace
        key={conversationId ?? 'new'}
        currentUserId={user.id}
        initialConversationId={conversationId}
        initialMessages={messages}
        initialContext={context}
        conversations={conversations}
        initialDraft={draft}
      />
    </main>
  );
}

interface WorkspaceData {
  conversations: ConversationSummary[];
  conversationId?: string;
  messages: ChatMessage[];
  context: ChatContext;
  draft?: { text: string };
}

async function loadChatWorkspaceData(userId: string, c: string | undefined, revise: string | undefined, report: string | undefined, fresh = false): Promise<WorkspaceData> {
  const supabase = await createSupabaseServerClient();
  const empty: WorkspaceData = {
    conversations: [],
    messages: [],
    context: { currentObject: null, pendingConfirmation: null, pendingScope: null },
  };
  const { data: conversationRows, error } = await supabase.from('conversations')
    .select('id,title,updated_at').eq('user_id', userId)
    .order('updated_at', { ascending: false }).limit(50);
  if (error) throw error;
  const conversations: ConversationSummary[] = (conversationRows ?? []).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    updatedAt: row.updated_at as string,
  }));

  // 旧入口兼容：?revise= 从报告页带回复试稿，直接进入对应作文的聊天上下文并预填正文。
  // 该分支独立于历史对话：即使没有对话也成立，因此放在对话加载之前。
  if (revise) {
    const { data: revision } = await supabase.from('essay_revisions')
      .select('id,essay_id,input,created_at').eq('id', revise).eq('user_id', userId).maybeSingle();
    if (revision) {
      const { data: essay } = await supabase.from('essays')
        .select('id,title').eq('id', revision.essay_id as string).eq('user_id', userId).maybeSingle();
      let text = '';
      try {
        const parsed = parseGradingInput({ ...(revision.input as Record<string, unknown>), essayId: revision.essay_id as string });
        text = parsed.assessmentType === 'paper1' ? (parsed.responses[0]?.content ?? '') : parsed.content;
      } catch {
        text = '';
      }
      return {
        conversations,
        conversationId: undefined,
        messages: [],
        draft: { text },
        context: {
          currentObject: essay ? { type: 'essay', id: essay.id as string, title: essay.title as string, at: revision.created_at as string } : null,
          pendingConfirmation: null,
          pendingScope: null,
        },
      };
    }
  }

  // 旧报告链接继续可用：?report= 进入统一聊天并标识该报告为当前讨论对象。
  if (report) {
    const { data: reportRow } = await supabase.from('reports')
      .select('id,status,created_at,essay_revisions!inner(essays!inner(title))')
      .eq('id', report).eq('user_id', userId).maybeSingle();
    if (reportRow) {
      const row = reportRow as unknown as {
        id: string;
        status: string;
        created_at: string;
        essay_revisions: { essays: { title: string } | null };
      };
      return {
        conversations,
        conversationId: undefined,
        messages: [],
        context: {
          currentObject: {
            type: 'report' as const,
            id: row.id,
            title: row.essay_revisions.essays?.title ?? '历史报告',
            at: row.created_at,
          },
          pendingConfirmation: null,
          pendingScope: null,
        },
      };
    }
  }

  // 默认进入新对话；只有显式 ?c= 深链才恢复历史会话。
  const target = fresh ? null : (conversations.find((item) => item.id === c) ?? null);
  if (!target) return { ...empty, conversations };

  const { data: messageRows, error: messageError } = await supabase.from('messages')
    .select('id,role,content,citations,paragraph_feedback,structured_content,created_at').eq('conversation_id', target.id)
    .order('created_at', { ascending: true });
  if (messageError) throw messageError;
  // 历史消息需要带回附件文件名：附件单独存表，按会话联查后归并到消息。
  const { data: attachmentRows, error: attachmentError } = await supabase.from('attachments')
    .select('message_id,filename').eq('conversation_id', target.id);
  if (attachmentError) throw attachmentError;
  const attachmentsByMessage = new Map<string, Array<{ filename: string }>>();
  for (const row of (attachmentRows ?? []) as Array<{ message_id: string; filename: string }>) {
    const list = attachmentsByMessage.get(row.message_id) ?? [];
    list.push({ filename: row.filename });
    attachmentsByMessage.set(row.message_id, list);
  }
  const { data: conversationRow } = await supabase.from('conversations')
    .select('context').eq('id', target.id).eq('user_id', userId).maybeSingle();
  const rawContext = ((conversationRow?.context ?? {}) as Partial<ChatContext>);
  const data: WorkspaceData = {
    conversations,
    conversationId: target.id,
    messages: (messageRows ?? []).map((row) => ({
      id: row.id as string,
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: row.content as string,
      citations: (row.citations ?? []) as Citation[],
      paragraphFeedback: (row.paragraph_feedback ?? null) as ChatMessage['paragraphFeedback'],
      structured: normalizeStructuredContent((row.structured_content ?? undefined) as ChatMessage['structured']),
      createdAt: row.created_at as string,
      attachments: attachmentsByMessage.get(row.id as string),
    })),
    context: {
      currentObject: rawContext.currentObject ?? null,
      pendingConfirmation: rawContext.pendingConfirmation ?? null,
      pendingScope: rawContext.pendingScope ?? null,
    },
  };

  return data;
}
