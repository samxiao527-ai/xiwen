'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SquarePen } from 'lucide-react';
import type { ChatComposerRef } from './chat-composer';
import type { Citation } from '@/lib/knowledge/types';
import type { ChatContext } from '@/lib/chat/schema';
import { ChatExamples, ChatWelcome } from './chat-empty-state';
import { ChatComposer, draftStorageKey, readChatDraft, type SendOutcome } from './chat-composer';
import type { AttachmentChipState } from './attachment-chip';
import { MessageList, type ChatMessage } from './message-list';
import { reduceChatStages, type ChatPendingStage } from './pending-stages';
import { CHAT_NDJSON_MEDIA_TYPE, readChatEventStream, type ChatStreamEvent } from '@/lib/chat/events';
import { createReplyTraceRecorder, normalizeReplyTrace, type ReplyTrace } from '@/lib/chat/reply-trace';
import { ConversationDrawer, ConversationSidebar, type ConversationSummary } from './conversation-sidebar';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { MobileHistoryRail, useProductHistory } from '@/components/product-history';
import { normalizeStructuredContent } from '@/lib/chat/structured-content';
import { ConsentGate } from '@/components/consent-gate';

const EMPTY_CONTEXT: ChatContext = { currentObject: null, pendingConfirmation: null, pendingScope: null };

interface ChatDecisionPayload {
  context?: ChatContext;
  structured?: {
    qa?: {
      kind?: string;
      claims?: Array<{ citations?: Citation[] }>;
      paragraphFeedback?: ChatMessage['paragraphFeedback'];
      trace?: unknown;
      presentation?: unknown;
    };
  };
  task?: ChatMessage['task'];
}

interface ChatResponseBody {
  conversationId?: string;
  assistantMessageId?: string;
  message?: string;
  warning?: unknown;
  decision?: ChatDecisionPayload | null;
  error?: string;
}

interface StoredMessageBody {
  id: string;
  role: string;
  content: string;
  citations: unknown;
  attachments?: unknown;
  paragraphFeedback?: unknown;
  paragraph_feedback?: unknown;
  structuredContent?: unknown;
  structured_content?: unknown;
  createdAt?: string;
  created_at?: string;
}

interface ConversationDetailBody {
  conversation?: { context?: unknown };
  messages?: StoredMessageBody[];
  error?: string;
}

function mapStoredMessage(message: StoredMessageBody): ChatMessage {
  const attachments = Array.isArray(message.attachments)
    ? (message.attachments as Array<{ filename?: unknown }>)
        .filter((item) => typeof item.filename === 'string')
        .map((item) => ({ filename: item.filename as string }))
    : undefined;
  return {
    id: message.id,
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content: message.content,
    citations: (message.citations ?? []) as Citation[],
    paragraphFeedback: (message.paragraph_feedback ?? message.paragraphFeedback ?? null) as ChatMessage['paragraphFeedback'],
    structured: normalizeStructuredContent((message.structured_content ?? message.structuredContent ?? undefined) as ChatMessage['structured']),
    createdAt: message.created_at ?? message.createdAt,
    ...(attachments?.length ? { attachments } : {}),
  };
}

// 对话与地址栏同步：?c= 是当前对话的唯一来源，刷新/分享链接都能回到同一会话。
function conversationUrl(id: string | undefined): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('revise');
  url.searchParams.delete('report');
  url.searchParams.delete('new');
  if (id) url.searchParams.set('c', id);
  else url.searchParams.delete('c');
  return `${url.pathname}${url.search}${url.hash}`;
}

function warningText(warning: unknown): string {
  if (!warning) return '';
  if (typeof warning === 'string') return warning;
  if (typeof warning === 'object' && 'message' in warning && typeof (warning as { message?: unknown }).message === 'string') {
    return (warning as { message: string }).message;
  }
  return '';
}

export function ChatWorkspace({
  currentUserId,
  initialConversationId,
  initialMessages,
  initialContext,
  conversations: initialConversations,
  initialDraft,
}: {
  currentUserId: string;
  initialConversationId?: string;
  initialMessages: ChatMessage[];
  initialContext: ChatContext;
  conversations: ConversationSummary[];
  initialDraft?: { text: string };
}) {
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversationId);
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [context, setContext] = useState<ChatContext>(initialContext);
  const [conversations, setConversations] = useState<ConversationSummary[]>(initialConversations);
  const draftKey = draftStorageKey(conversationId);
  const subscribeDraft = useCallback((onStoreChange: () => void) => {
    if (typeof window === 'undefined') return () => {};
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea === window.sessionStorage && event.key === draftKey) onStoreChange();
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [draftKey]);
  const externalDraft = useSyncExternalStore(
    subscribeDraft,
    () => typeof window === 'undefined' ? '' : readChatDraft(draftKey).text,
    () => '',
  );
  const draftReady = useSyncExternalStore(
    subscribeDraft,
    () => typeof window !== 'undefined',
    () => false,
  );
  const [draftEdit, setDraftEdit] = useState<{ draftKey: string; text: string } | null>(null);
  // 旧入口带回的预填稿只属于首屏会话；发送后拿到新会话 ID 时不能再把旧稿填回输入框。
  const seededDraft = conversationId === initialConversationId ? initialDraft?.text : undefined;
  const value = draftEdit !== null && draftEdit.draftKey === draftKey ? draftEdit.text : seededDraft ?? externalDraft;
  const setValue = useCallback((text: string, targetDraftKey: string = draftKey) => {
    setDraftEdit({ draftKey: targetDraftKey, text });
  }, [draftKey]);
  const { open: historyOpen, setOpen: setHistoryOpen, isMobile } = useProductHistory();
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [pendingStages, setPendingStages] = useState<ChatPendingStage[]>([]);
  const [pendingStartedAt, setPendingStartedAt] = useState<number | undefined>(undefined);
  const [error, setError] = useState('');
  const [reloginHref, setReloginHref] = useState<string | undefined>();
  const [notice, setNotice] = useState('');
  // 在途 send 的闭包捕获的是发起时的 conversationId；用 ref 读取响应到达时的当前会话。
  const activeConversationRef = useRef<string | undefined>(initialConversationId);
  useEffect(() => {
    activeConversationRef.current = conversationId;
  }, [conversationId]);
  // 同一（会话, 正文, 附件）在获得成功响应前复用同一 clientRequestId：
  // 网络失败后重试走服务端重放/任务幂等，不会重复批改；成功后才更换。
  const pendingRequestRef = useRef<{ key: string; requestId: string } | null>(null);
  const pendingAbortRef = useRef<AbortController | null>(null);
  const pendingTurnRef = useRef<{ localId: string; originConversationId: string | undefined } | null>(null);
  const lastAttemptRef = useRef<{ text: string; attachments: AttachmentChipState[] } | null>(null);
  const composerRef = useRef<ChatComposerRef>(null);
  const chatMainRef = useRef<HTMLElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);

  async function refreshConversations() {
    try {
      const response = await fetch('/api/conversations');
      const data = await response.json().catch(() => ({})) as { conversations?: ConversationSummary[] };
      if (response.ok && data.conversations) setConversations(data.conversations);
    } catch {
      // 列表刷新失败不影响当前对话。
    }
  }

  async function send(text: string, attachments: AttachmentChipState[]): Promise<SendOutcome> {
    if (loading) return 'failed';
    const ready = attachments.filter((chip) => chip.status === 'ready');
    if (!text.trim() && ready.length === 0) return 'failed';
    lastAttemptRef.current = { text, attachments };
    // 捕获发送时所属会话：响应只应落在原会话，切换后不得污染当前视图。
    const originConversationId = conversationId;
    setLoading(true);
    setPendingStages([]);
    const traceRecorder = createReplyTraceRecorder();
    setPendingStartedAt(Date.now());
    setError('');
    setReloginHref(undefined);
    setNotice('');
    const localId = `local-${crypto.randomUUID()}`;
    setCancelling(false);
    pendingTurnRef.current = { localId, originConversationId };
    const userMessage: ChatMessage = {
      id: localId,
      role: 'user',
      content: text,
      citations: [],
      attachments: ready.map((chip) => ({ filename: chip.filename })),
      shouldAnimate: true,
    };
    const assistantMessage = (data: ChatResponseBody, trace?: ReplyTrace): ChatMessage => ({
      id: data.assistantMessageId ?? `assistant-${localId}`,
      role: 'assistant',
      content: data.message ?? '',
      citations: data.decision?.structured?.qa?.claims?.flatMap((claim) => claim.citations ?? []) ?? [],
      paragraphFeedback: data.decision?.structured?.qa?.paragraphFeedback ?? null,
      task: data.decision?.task ?? null,
      structured: normalizeStructuredContent(data.decision ?? undefined) as ChatMessage['structured'],
      warning: warningText(data.warning) || undefined,
      createdAt: new Date().toISOString(),
      shouldAnimate: true,
      ...(trace ? { trace } : {}),
    });
    setMessages((current) => [...current, userMessage]);
    const requestKey = JSON.stringify([
      originConversationId ?? null,
      text,
      ready.map(({ filename, mimeType, sizeBytes, text: extracted }) => ({ filename, mimeType, sizeBytes, text: extracted })),
    ]);
    const cached = pendingRequestRef.current;
    const clientRequestId = cached && cached.key === requestKey ? cached.requestId : crypto.randomUUID();
    pendingRequestRef.current = { key: requestKey, requestId: clientRequestId };
    const abortController = new AbortController();
    pendingAbortRef.current = abortController;
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: CHAT_NDJSON_MEDIA_TYPE },
        signal: abortController.signal,
        body: JSON.stringify({
          conversationId,
          content: text,
          attachments: ready.map(({ filename, mimeType, sizeBytes, text: extracted }) => ({ filename, mimeType, sizeBytes, text: extracted })),
          clientRequestId,
          // 旧 ?revise= / ?report= 入口：新会话首条消息把当前对象带给服务端播种
          // （归属由服务端重新校验；已有会话忽略该字段，上下文不被客户端覆盖）。
          ...(!conversationId && context.currentObject && context.currentObject.type !== 'task'
            ? { contextObject: { type: context.currentObject.type, id: context.currentObject.id } }
            : {}),
        }),
      });
      if (pendingTurnRef.current?.localId !== localId) return 'failed';
      const isEventStream = response.headers.get('content-type')?.includes(CHAT_NDJSON_MEDIA_TYPE) ?? false;
      let data: ChatResponseBody = {};
      const streamOutcome: {
        receivedFinal: boolean;
        error: Extract<ChatStreamEvent, { type: 'error' }> | null;
      } = { receivedFinal: false, error: null };
      if (isEventStream) {
        await readChatEventStream(response, async (event) => {
          if (pendingTurnRef.current?.localId !== localId) return;
          if (event.type === 'status') {
            traceRecorder.record(event);
            if (activeConversationRef.current === originConversationId) {
              setPendingStages((current) => reduceChatStages(current, event));
            }
          } else if (event.type === 'final') {
            streamOutcome.receivedFinal = true;
            data = event.payload as unknown as ChatResponseBody;
          } else {
            streamOutcome.error = event;
            data = { error: event.error };
          }
        });
      } else {
        data = await response.json().catch(() => ({})) as ChatResponseBody;
      }
      if (pendingTurnRef.current?.localId !== localId) return 'failed';
      const streamFailure = streamOutcome.error as Extract<ChatStreamEvent, { type: 'error' }> | null;
      const succeeded = response.ok && !streamFailure && (!isEventStream || streamOutcome.receivedFinal);
      if (succeeded) pendingRequestRef.current = null;
      // 响应只允许落在发送时所属会话；用户已切换时不追加消息/上下文，也不拉回会话标识。
      const stillOnOrigin = activeConversationRef.current === originConversationId;
      if (!succeeded) {
        if ((streamFailure?.status ?? response.status) === 401 && stillOnOrigin) {
          // 重新登录后回到原位置（含 ?c= 深链），任务上下文不丢。
          const back = window.location.pathname + window.location.search;
          setReloginHref(`/login?auth=required&next=${encodeURIComponent(back)}`);
        }
        throw new Error(streamFailure?.error ?? data.error ?? '暂时无法回复，请稍后重试。你的输入已保留。');
      }
      if (stillOnOrigin) {
        const decision = data.decision ?? null;
        // 优先使用服务端记录的真实阶段耗时；旧接口/测试替身没有轨迹时退回本次客户端实际收到的事件。
        const qaPayload = decision?.structured?.qa;
        const trace = qaPayload
          ? normalizeReplyTrace(qaPayload.trace) ?? normalizeReplyTrace(traceRecorder.snapshot())
          : undefined;
        setConversationId(data.conversationId);
        if (decision?.context) setContext(decision.context);
        setMessages((current) => {
          // 切换过又切回时当前列表可能不含乐观消息，补回完整回合。
          const withUser = current.some((message) => message.id === localId)
            ? current
            : [...current, userMessage];
          return [...withUser, assistantMessage(data, trace)];
        });
        const warning = warningText(data.warning);
        if (warning) setNotice(warning);
        // 发送成功后地址栏指向当前会话：刷新留在原地；
        // 旧入口 ?revise=/?report=/?new= 的参数同时剥离，刷新不再重填旧稿或误开新对话。
        window.history.replaceState(null, '', conversationUrl(data.conversationId));
      }
      // 无论落在哪一会话，新会话都应出现在历史列表中。
      void refreshConversations();
      return stillOnOrigin ? 'landed' : 'diverted';
    } catch (cause) {
      const stillPending = pendingTurnRef.current?.localId === localId;
      if (stillPending && activeConversationRef.current === originConversationId) {
        setMessages((current) => current.filter((message) => message.id !== localId));
        setError(toUserErrorMessage(cause, 'operation'));
      }
      return 'failed';
    } finally {
      if (pendingTurnRef.current?.localId === localId) pendingTurnRef.current = null;
      if (pendingAbortRef.current === abortController) pendingAbortRef.current = null;
      setCancelling(false);
      setLoading(false);
    }
  }

  function cancelPendingRequest() {
    const pendingTurn = pendingTurnRef.current;
    if (!pendingTurn) return;
    pendingTurnRef.current = null;
    pendingAbortRef.current?.abort();
    if (activeConversationRef.current === pendingTurn.originConversationId) {
      setMessages((current) => current.filter((message) => message.id !== pendingTurn.localId));
      setNotice('已停止等待本次回复；后台任务可能仍会继续。');
    }
    setCancelling(true);
    setLoading(false);
  }

  function retryLastAttempt() {
    const attempt = lastAttemptRef.current;
    if (!attempt) return;
    void send(attempt.text, attempt.attachments).then((outcome) => {
      if (outcome === 'landed') composerRef.current?.clearIfMatches(attempt.text, attempt.attachments);
    });
  }

  function chooseExample(text: string) {
    setValue(text);
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  async function selectConversation(id: string, options?: { push?: boolean }) {
    if (id === conversationId) return;
    if (isMobile) setHistoryOpen(false);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/conversations/${id}`);
      const data = await response.json().catch(() => ({})) as ConversationDetailBody;
      if (!response.ok) throw new Error(data.error ?? '暂时无法读取对话，请稍后重试。');
      const rawContext = (data.conversation?.context ?? {}) as Partial<ChatContext>;
      setConversationId(id);
      setContext({
        currentObject: rawContext.currentObject ?? null,
        pendingConfirmation: rawContext.pendingConfirmation ?? null,
        pendingScope: rawContext.pendingScope ?? null,
      });
      setMessages((data.messages ?? []).map(mapStoredMessage));
      if (options?.push !== false) window.history.pushState(null, '', conversationUrl(id));
    } catch (cause) {
      setError(toUserErrorMessage(cause, 'operation'));
    }
  }

  async function renameConversation(id: string, title: string) {
    const response = await fetch(`/api/conversations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    const data = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(data.error ?? '暂时无法重命名，请稍后重试。');
    setConversations((current) => current.map((item) => item.id === id ? { ...item, title } : item));
  }

  async function deleteConversation(id: string) {
    const response = await fetch(`/api/conversations/${id}`, { method: 'DELETE' });
    const data = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(data.error ?? '暂时无法删除，请稍后重试。');
    setConversations((current) => current.filter((item) => item.id !== id));
    if (id === conversationId) startNewConversation();
  }

  function startNewConversation(options?: { push?: boolean }) {
    setConversationId(undefined);
    setMessages([]);
    setContext(EMPTY_CONTEXT);
    setError('');
    setNotice('');
    if (options?.push !== false) window.history.pushState(null, '', conversationUrl(undefined));
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  // 浏览器前进/后退：按地址栏 ?c= 恢复对应对话，不再次写入历史。
  useEffect(() => {
    function onPopState() {
      const id = new URL(window.location.href).searchParams.get('c');
      if (id && id !== activeConversationRef.current) void selectConversation(id, { push: false });
      if (!id && activeConversationRef.current) startNewConversation({ push: false });
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 全局阻止文件拖放到浏览器时直接打开。
  useEffect(() => {
    function hasFiles(dataTransfer: DataTransfer | null): boolean {
      if (!dataTransfer) return false;
      return Array.from(dataTransfer.types).some((type) => type === 'Files');
    }
    function preventDefault(event: DragEvent) {
      if (hasFiles(event.dataTransfer)) event.preventDefault();
    }
    window.addEventListener('dragover', preventDefault);
    window.addEventListener('drop', preventDefault);
    return () => {
      window.removeEventListener('dragover', preventDefault);
      window.removeEventListener('drop', preventDefault);
    };
  }, []);

  // 用原生事件给 chat-main 绑定拖拽，比 React 合成事件在复杂滚动容器里更稳。
  useEffect(() => {
    const el = chatMainRef.current;
    if (!el) return;

    function hasFiles(dataTransfer: DataTransfer | null): boolean {
      if (!dataTransfer) return false;
      return Array.from(dataTransfer.types).some((type) => type === 'Files');
    }

    function onDragOver(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    }

    function onDragEnter(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current += 1;
      if (dragDepth.current === 1) {
        console.log('[dropzone] 拖拽进入');
        setDragActive(true);
      }
    }

    function onDragLeave(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragActive(false);
    }

    function onDrop(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      const files = event.dataTransfer?.files;
      if (!files) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragActive(false);
      console.log('[dropzone] 收到文件:', files.length);
      composerRef.current?.addFiles(files);
    }

    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragenter', onDragEnter);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);
    return () => {
      el.removeEventListener('dragover', onDragOver);
      el.removeEventListener('dragenter', onDragEnter);
      el.removeEventListener('dragleave', onDragLeave);
      el.removeEventListener('drop', onDrop);
    };
  }, []);

  const activePreview = messages.length ? messages[messages.length - 1]?.content : undefined;
  const isLanding = messages.length === 0 && !error;
  const composer = (
    <ChatComposer
      ref={composerRef}
      conversationId={conversationId}
      currentObject={context.currentObject}
      value={value}
      onValueChange={setValue}
      draftReady={draftReady}
      loading={loading || cancelling}
      variant={isLanding ? 'landing' : 'conversation'}
      onCancel={cancelPendingRequest}
      onSend={send}
    />
  );

  return (
    <div className="chat-app">
      <div className="chat-body">
        {isMobile ? (
          <MobileHistoryRail controls="conversation-drawer" open={historyOpen}>
            <button
              type="button"
              className="chat-sidebar-icon-button chat-sidebar-rail-button"
              aria-label="开始新对话"
              title="新建会话"
              onClick={() => startNewConversation()}
            >
              <SquarePen size={18} aria-hidden="true" />
            </button>
          </MobileHistoryRail>
        ) : null}
        <section
          ref={chatMainRef}
          className={`chat-main${dragActive ? ' drag-active' : ''}`}
          aria-label="对话工作区"
        >
          <ConsentGate />
          {notice ? <p className="workspace-notice" role="status">{notice}</p> : null}
          {dragActive ? (
            <div className="composer-drop-overlay chat-main-drop-overlay">
              <p>拖到这里上传文件</p>
            </div>
          ) : null}
          <div className={`chat-stage${isLanding ? ' chat-empty' : ''}`}>
            {isLanding ? <ChatWelcome /> : null}
            {!isLanding ? (
              <>
                <h1 className="visually-hidden">析文对话工作区</h1>
                <MessageList
                  currentUserId={currentUserId}
                  messages={messages}
                  pending={loading}
                  pendingStages={pendingStages}
                  pendingStartedAt={pendingStartedAt}
                  error={error}
                  reloginHref={reloginHref}
                  onRetry={retryLastAttempt}
                  onSendText={(text) => { void send(text, []); }}
                />
              </>
            ) : null}
            <div className="chat-stage__composer-wrap">
              <div className={`chat-composer-area${isLanding ? ' chat-composer-area--landing' : ''}`}>{composer}</div>
              {isLanding ? <ChatExamples onChoose={chooseExample} /> : null}
            </div>
          </div>
        </section>
        {!isMobile ? (
          <ConversationSidebar
            conversations={conversations}
            activeId={conversationId}
            activePreview={activePreview}
            onSelect={selectConversation}
            onRename={renameConversation}
            onDelete={deleteConversation}
            collapsed={!historyOpen}
            onToggle={() => setHistoryOpen(!historyOpen)}
            onNewConversation={() => startNewConversation()}
          />
        ) : null}
      </div>
      <ConversationDrawer
        open={isMobile && historyOpen}
        onClose={() => setHistoryOpen(false)}
        conversations={conversations}
        activeId={conversationId}
        activePreview={activePreview}
        onSelect={selectConversation}
        onRename={renameConversation}
        onDelete={deleteConversation}
      />
    </div>
  );
}
