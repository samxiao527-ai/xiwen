'use client';

import Link from 'next/link';
import { ArrowDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Citation } from '@/lib/knowledge/types';
import type { GradingInput } from '@/lib/grading/schema';
import { writeReportHandoff } from '@/lib/report-handoff';
import { citationLabel } from '@/lib/knowledge/citations';
import { CitationDrawer } from '@/components/citation-drawer';

import type { ParagraphFeedback as ParagraphFeedbackData } from '@/lib/qa/schema';
import { ParagraphFeedback } from '@/components/paragraph-feedback';
import { ChatAvatar, UserBubble } from '@/components/ui/chat-primitives';
import { AnalysisScopeCard, type AnalysisScopeItem } from './analysis-scope-card';
import { MemoryManager, type MemoryItemData } from './memory-manager';
import { TaskStatus, type TaskStatusData } from './task-status';
import { chatStageText, type ChatPendingStage } from './pending-stages';
import { useMessageEntry } from '@/hooks/use-message-entry';
import { useTypewriter } from '@/hooks/use-typewriter';

export interface ChatMessageAttachment {
  filename: string;
}

export interface ChatCandidate {
  type: string;
  id: string;
  title: string;
  label: string;
}

// 消息结构化内容：服务端 decision（去掉 message/warning）的原始快照，
// 聊天界面只按既有契约渲染，不自行推断分数、记忆或分析结论。
export interface ChatStructuredContent {
  kind?: string;
  task?: TaskStatusData;
  reportId?: string;
  essayId?: string;
  export?: { reportId: string; title: string };
  candidates?: ChatCandidate[];
  suggestions?: Array<{ field: 'level'; value: 'SL' | 'HL'; source: string }>;
  missing?: string[];
  confirmation?: { id: string; type: string; targetLabel: string; scope?: string };
  asOf?: string;
  fromDate?: string;
  toDate?: string;
  essayCount?: number;
  readingList?: AnalysisScopeItem[];
  singleEssay?: boolean;
  memories?: MemoryItemData[];
  savedDraft?: { essayId: string; revisionId: string };
  reportHandoff?: boolean;
  reportDraft?: GradingInput;
  cleared?: number;
  qa?: { thinking?: string[] };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  thinking?: string[];
  paragraphFeedback?: ParagraphFeedbackData | null;
  attachments?: ChatMessageAttachment[];
  task?: TaskStatusData | null;
  structured?: ChatStructuredContent;
  warning?: string;
  createdAt?: string;
  shouldAnimate?: boolean;
}

function formatAssistantDate(iso?: string): string {
  if (!iso) return '';
  try {
    const date = new Date(iso);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

function isListLine(line: string): boolean {
  return /^[-•*]\s/.test(line);
}

function parseAssistantContent(content: string) {
  const blocks = content.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  const summary = blocks[0] ?? '';
  const rest = blocks.slice(1);
  const expressionIndex = rest.findIndex((paragraph) => /^([可用]|参考)?[表达句式]/.test(paragraph));
  const bodyBlocks = expressionIndex >= 0 ? rest.slice(0, expressionIndex) : rest;
  const expressions = expressionIndex >= 0 ? rest.slice(expressionIndex) : [];
  const body: string[] = [];
  for (const block of bodyBlocks) {
    const lines = block.split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (lines.some(isListLine)) {
      body.push(...lines);
    } else {
      body.push(lines.join(' '));
    }
  }
  return { summary, body, expressions };
}

function GuidanceParagraph({ paragraph }: { paragraph: string }) {
  const sentenceEnd = paragraph.indexOf('。');
  const colonEnd = paragraph.indexOf('：');
  const breakAt = colonEnd >= 0 && colonEnd <= 24
    ? colonEnd + 1
    : sentenceEnd >= 0 && sentenceEnd <= 28
      ? sentenceEnd + 1
      : 0;
  if (!breakAt) return <p>{paragraph}</p>;
  return <p><strong>{paragraph.slice(0, breakAt)}</strong>{paragraph.slice(breakAt)}</p>;
}

function AssistantContent({ content }: { content: string }) {
  const { summary, body, expressions } = parseAssistantContent(content);
  return (
    <div className="assistant-content">
      {summary ? <p className="assistant-summary">{summary}</p> : null}
      {body.length > 0 ? (
        <div className="assistant-body">
          {body.map((paragraph, index) => (
            isListLine(paragraph)
              ? <p key={index} className="assistant-list-item">{paragraph}</p>
              : <GuidanceParagraph key={index} paragraph={paragraph} />
          ))}
        </div>
      ) : null}
      {expressions.length > 0 ? (
        <div className="assistant-expressions">
          <p className="assistant-section-title">可用表达</p>
          {expressions.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </div>
      ) : null}
    </div>
  );
}

// 「导出报告」/批改完成后给出可点的报告入口，用户不再需要自己找报告页面。
function ReportLinkCard({ reportId, title }: { reportId: string; title?: string }) {
  return (
    <p className="report-link-card">
      <Link className="button button-secondary" href={`/reports/${reportId}`}>
        打开报告{title ? `《${title}》` : ''}（可导出 PDF）
      </Link>
    </p>
  );
}

export function MessageList({
  currentUserId,
  messages,
  pending = false,
  pendingStages = [],
  error = '',
  reloginHref,
  onRetry,
  onSendText,
}: {
  currentUserId: string;
  messages: ChatMessage[];
  pending?: boolean;
  pendingStages?: ChatPendingStage[];
  error?: string;
  reloginHref?: string;
  onRetry: () => void;
  onSendText: (text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);
  const citationTriggerRef = useRef<HTMLButtonElement | null>(null);
  const lastSeenCountRef = useRef(0);
  const prevMessageCountRef = useRef(messages.length);

  // 初始化时滚动到底部并同步未读基准。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    shouldAutoScrollRef.current = true;
    lastSeenCountRef.current = messages.length;
    prevMessageCountRef.current = messages.length;
  }, []);

  // 消息新增时：用户发送的消息始终回底；AI 回复仅在用户已在底部时自动滚动，
  // 否则累加未读计数，配合「回到底部」badge 提示用户查看新消息。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const added = messages.length - prevMessageCountRef.current;
    prevMessageCountRef.current = messages.length;
    if (added <= 0) return;

    const lastMessage = messages[messages.length - 1];
    const shouldStick = shouldAutoScrollRef.current || lastMessage?.role === 'user';
    if (shouldStick) {
      shouldAutoScrollRef.current = true;
      el.scrollTop = el.scrollHeight;
      setShowScrollToBottom(false);
      setUnreadCount(0);
      lastSeenCountRef.current = messages.length;
    } else {
      setUnreadCount((current) => current + added);
      lastSeenCountRef.current = messages.length;
    }
  }, [messages.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const scroller = el;
    const list = scroller.querySelector('.message-list');
    const resizeObserver = new ResizeObserver(() => {
      if (shouldAutoScrollRef.current) scroller.scrollTop = scroller.scrollHeight;
    });
    if (list) resizeObserver.observe(list);
    function updateScrollState() {
      const distanceFromBottom = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      const wasNearBottom = shouldAutoScrollRef.current;
      shouldAutoScrollRef.current = distanceFromBottom <= 80;
      setShowScrollToBottom(distanceFromBottom > 80);
      // 当用户手动滚动到底部时，清空未读计数
      if (shouldAutoScrollRef.current && !wasNearBottom) {
        setUnreadCount(0);
        lastSeenCountRef.current = messages.length;
      }
    }
    scroller.addEventListener('scroll', updateScrollState, { passive: true });
    updateScrollState();
    return () => {
      scroller.removeEventListener('scroll', updateScrollState);
      resizeObserver.disconnect();
    };
  }, []);



  function openCitation(citation: Citation, trigger: HTMLButtonElement) {
    citationTriggerRef.current = trigger;
    setSelectedCitation(citation);
  }

  function closeCitation() {
    setSelectedCitation(null);
    citationTriggerRef.current?.focus({ preventScroll: true });
  }

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    shouldAutoScrollRef.current = true;
    setUnreadCount(0);
    lastSeenCountRef.current = messages.length;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  }

  // 只播报最新到达：任务进度等消息列表变化但回复未新增时不重复刷屏；
  // 正文明细留在消息列表中供读屏浏览，播报保持简洁。
  const assistantCount = messages.filter((message) => message.role === 'assistant').length;

  // 只有最新消息启用打字机效果；历史消息直接显示完整内容。
  const lastAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant') return i;
    }
    return -1;
  }, [messages]);

  return (
    <div className="message-scroll-wrap">
      <div className="message-scroll" ref={scrollRef} tabIndex={-1}>
        <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true" aria-label="最新回复">
          {assistantCount > 0 ? `析文回复了新消息（第 ${assistantCount} 条）` : ''}
        </p>
        <ol className="message-list chat-messages" aria-label="对话消息">
          {messages.map((message, index) => {
          const isLatestAssistant = index === lastAssistantIndex && !pending && !error;
          return (
            <MessageItem
              key={message.id}
              currentUserId={currentUserId}
              message={message}
              animateEntry={Boolean(message.shouldAnimate)}
              useTypewriter={isLatestAssistant && Boolean(message.shouldAnimate)}
              thinkingExpanded={isLatestAssistant}
              onSendText={onSendText}
              onCitation={openCitation}
            />
          );
        })}
        {pending ? (
          <PendingMessage stages={pendingStages} />
        ) : null}
        {error ? (
          <li className="message message-error">
            <div className="chat-error" role="alert">
              <p>{error}</p>
              <div className="chat-error-actions">
                <button type="button" className="button button-secondary" onClick={onRetry}>重新生成</button>
                {reloginHref ? <a className="alert-link" href={reloginHref}>重新登录</a> : null}
              </div>
            </div>
          </li>
        ) : null}
        </ol>
      </div>
      {showScrollToBottom ? (
        <button type="button" className="scroll-to-bottom" aria-label="回到底部" onClick={scrollToBottom}>
          <ArrowDown size={20} aria-hidden="true" />
          {unreadCount > 0 ? <span className="scroll-to-bottom-badge" aria-hidden="true">{unreadCount}</span> : null}
        </button>
      ) : null}
      <CitationDrawer citation={selectedCitation} onClose={closeCitation} />
    </div>
  );
}

function MessageItem({
  currentUserId,
  message,
  animateEntry,
  useTypewriter: enableTypewriter,
  thinkingExpanded,
  onSendText,
  onCitation,
}: {
  currentUserId: string;
  message: ChatMessage;
  animateEntry: boolean;
  useTypewriter: boolean;
  thinkingExpanded: boolean;
  onSendText: (text: string) => void;
  onCitation: (citation: Citation, trigger: HTMLButtonElement) => void;
}) {
  const { ref, entered } = useMessageEntry(animateEntry);
  const thinking = message.thinking ?? message.structured?.qa?.thinking ?? [];

  const structuredContent = message.role === 'assistant' ? (
    <>
      {thinking.length ? (
        <details className="assistant-thinking-summary" open={thinkingExpanded}>
          <summary>思考摘要 <span>模型生成</span></summary>
          <ol>
            {thinking.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
          </ol>
        </details>
      ) : null}
      {message.attachments?.length ? (
        <ul className="attachment-list message-attachments" aria-label="消息附件">
          {message.attachments.map((item) => <li className="attachment-chip" key={item.filename}>{item.filename}</li>)}
        </ul>
      ) : null}
      <StreamingAssistantContent content={message.content} enabled={enableTypewriter} />
      {message.structured?.reportHandoff ? (
        <p className="report-link-card"><Link className="button button-primary" href="/reports/new" onClick={() => {
        if (message.structured?.reportDraft) {
          writeReportHandoff(sessionStorage, currentUserId, message.structured.reportDraft);
        }
      }}>前往详细报告</Link></p>
      ) : null}
      {message.structured?.kind === 'clarification' && message.structured.missing?.length ? (
        <ul className="clarification-list">
          {message.structured.missing.map((item) => <li key={item}>{item}</li>)}
        </ul>
      ) : null}
      {message.structured?.kind === 'task_created' && message.structured.suggestions?.length ? (
        <p className="slot-suggestion" role="note">
          已按长期记忆中的默认级别 {message.structured.suggestions[0].value} 预填；如需更正，直接告诉我“改成 {message.structured.suggestions[0].value === 'SL' ? 'HL' : 'SL'}”。
        </p>
      ) : null}
      {message.structured?.kind === 'task_created' && message.structured.task ? (
        <TaskStatus initial={message.structured.task} />
      ) : null}
      {message.structured?.kind === 'analysis_scope' && message.structured.readingList ? (
        <AnalysisScopeCard
          asOf={message.structured.asOf ?? ''}
          fromDate={message.structured.fromDate ?? ''}
          toDate={message.structured.toDate ?? ''}
          essayCount={message.structured.essayCount ?? message.structured.readingList.length}
          readingList={message.structured.readingList}
          singleEssay={Boolean(message.structured.singleEssay)}
          onResolve={(accept) => onSendText(accept ? '确认' : '取消')}
        />
      ) : null}
      {message.structured?.kind === 'memory_result' && message.structured.memories ? (
        <MemoryManager memories={message.structured.memories} warning={message.warning} />
      ) : null}
      {message.structured?.kind === 'confirmation' && message.structured.confirmation ? (
        <div className="confirmation-card">
          <p className="confirmation-label">待确认：{message.structured.confirmation.targetLabel}</p>
          <div className="confirmation-actions">
            <button type="button" className="button button-secondary" onClick={() => onSendText('确认')}>确认执行</button>
            <button type="button" className="button button-quiet" onClick={() => onSendText('取消')}>取消操作</button>
          </div>
        </div>
      ) : null}
      {message.structured?.export?.reportId ? (
        <ReportLinkCard reportId={message.structured.export.reportId} title={message.structured.export.title} />
      ) : null}
      {message.structured?.candidates?.length ? (
        <div className="candidate-list" role="group" aria-label="可选择的对象">
          {message.structured.candidates.map((candidate) => (
            <button
              type="button"
              key={candidate.id}
              className="candidate-chip"
              onClick={() => onSendText(`就选《${candidate.title}》`)}
            >
              {candidate.label}
            </button>
          ))}
        </div>
      ) : null}
      {message.paragraphFeedback ? <ParagraphFeedback feedback={message.paragraphFeedback} /> : null}
      {message.citations.length ? (
        <div className="citation-links message-citations">
          {message.citations.map((citation, citationIndex) => (
            <button
              type="button"
              key={`${citation.chunkId}-${citationIndex}`}
              aria-label={citationLabel(citation).replace('出处', `出处 ${citationIndex + 1}`)}
              onClick={(event) => onCitation(citation, event.currentTarget)}
            >
              出处 {citationIndex + 1}
            </button>
          ))}
        </div>
      ) : null}
      <div className="assistant-meta">
        {message.createdAt ? <time dateTime={message.createdAt}>{formatAssistantDate(message.createdAt)}</time> : null}
        <span>IB 中文 A</span>
      </div>
    </>
  ) : null;
  const userContent = message.role === 'user' ? (
    <>
      {message.attachments?.length ? (
        <ul className="attachment-list message-attachments" aria-label="消息附件">
          {message.attachments.map((item) => <li className="attachment-chip" key={item.filename}>{item.filename}</li>)}
        </ul>
      ) : null}
      <p>{message.content}</p>
    </>
  ) : null;

  return (
    <li ref={ref} className={`message message-${message.role}${message.shouldAnimate ? ' message-animated' : ''}${entered ? ' is-entered' : ''}`}>
      {message.role === 'assistant' ? (
        <>
          <ChatAvatar />
          <div className="message-content">{structuredContent}</div>
        </>
      ) : <UserBubble>{userContent}</UserBubble>}
    </li>
  );
}

function StreamingAssistantContent({ content, enabled }: { content: string; enabled: boolean }) {
  const { displayed, showCursor } = useTypewriter({ text: content, enabled });
  return (
    <span className={`assistant-streaming${showCursor ? ' is-streaming' : ''}`}>
      <AssistantContent content={displayed} />
      {showCursor ? <span className="stream-cursor" aria-hidden="true" /> : null}
    </span>
  );
}

export function PendingMessage({ stages }: { stages: ChatPendingStage[] }) {
  const { ref, entered } = useMessageEntry(true);
  const currentStage = stages.at(-1);

  return (
    <li ref={ref} className={`message message-assistant message-pending${entered ? ' is-entered' : ''}`}>
      <ChatAvatar animated />
      <div className="message-content">
        <div className="assistant-thinking" role="status" aria-live="polite">
          <p className="thinking-label">{currentStage ? chatStageText(currentStage) : '正在等待回复'}</p>
          {stages.length > 1 ? (
            <ol className="assistant-thinking-steps">
              {stages.slice(0, -1).map((stage) => (
                <li key={stage.stage} className="thinking-step is-complete">
                  <span className="thinking-step-marker" aria-hidden="true" />
                  <p className="thinking-step-label">{chatStageText(stage)}</p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </div>
    </li>
  );
}
