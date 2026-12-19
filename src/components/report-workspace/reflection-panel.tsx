'use client';

import { useRef, useState, type FormEvent } from 'react';

const GENERIC_ERROR = '暂时无法提交，请检查网络后重试；你的草稿已保留。';

export interface ReportReflectionTurn {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  reportId: string;
  responseIndex: number;
  anchorId: string | null;
  question: string;
  answer: string;
  createdAt: string;
}

interface ReflectionAnchor {
  id: string;
  label: string;
}

interface ReflectionPanelProps {
  reportId: string;
  responseIndex: number;
  anchor: ReflectionAnchor | null;
  available: boolean;
  initialTurns: ReportReflectionTurn[];
}

interface ChatSuccessPayload {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  message: string;
}

function isChatSuccessPayload(payload: unknown): payload is ChatSuccessPayload {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as Record<string, unknown>;
  return typeof candidate.conversationId === 'string'
    && typeof candidate.userMessageId === 'string'
    && typeof candidate.assistantMessageId === 'string'
    && typeof candidate.message === 'string';
}

function responseError(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const message = (payload as Record<string, unknown>).error;
  return typeof message === 'string' && message.trim() ? message : null;
}

function displayTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function ReflectionPanel({ reportId, responseIndex, anchor, available, initialTurns }: ReflectionPanelProps) {
  const [turns, setTurns] = useState(initialTurns);
  const [draft, setDraft] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>(
    () => initialTurns[initialTurns.length - 1]?.conversationId,
  );
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const sendingRef = useRef(false);
  const pendingRequestRef = useRef<{ key: string; requestId: string } | null>(null);
  const visibleTurns = turns.filter((turn) => turn.responseIndex === responseIndex);

  async function submitReflection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (content.length < 2 || sendingRef.current || !available) return;

    sendingRef.current = true;
    setSubmitting(true);
    setError('');
    const submittedResponseIndex = responseIndex;
    const submittedAnchor = anchor;
    const submittedConversationId = conversationId;
    const requestKey = JSON.stringify([
      submittedResponseIndex,
      submittedAnchor?.id ?? null,
      content,
      submittedConversationId ?? null,
    ]);
    const cachedRequest = pendingRequestRef.current;
    const clientRequestId = cachedRequest?.key === requestKey ? cachedRequest.requestId : crypto.randomUUID();
    pendingRequestRef.current = { key: requestKey, requestId: clientRequestId };

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          contextObject: { type: 'report', id: reportId },
          reflection: {
            responseIndex: submittedResponseIndex,
            ...(submittedAnchor ? { anchorId: submittedAnchor.id } : {}),
          },
          content,
          clientRequestId,
          ...(submittedConversationId ? { conversationId: submittedConversationId } : {}),
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(responseError(payload) ?? GENERIC_ERROR);
        return;
      }
      if (!isChatSuccessPayload(payload)) {
        setError(GENERIC_ERROR);
        return;
      }

      const turn: ReportReflectionTurn = {
        conversationId: payload.conversationId,
        userMessageId: payload.userMessageId,
        assistantMessageId: payload.assistantMessageId,
        reportId,
        responseIndex: submittedResponseIndex,
        anchorId: submittedAnchor?.id ?? null,
        question: content,
        answer: payload.message,
        createdAt: new Date().toISOString(),
      };
      setTurns((current) => (
        current.some((item) => item.assistantMessageId === turn.assistantMessageId) ? current : [...current, turn]
      ));
      setConversationId(payload.conversationId);
      setDraft('');
      pendingRequestRef.current = null;
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      sendingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="reflection-panel" aria-labelledby="reflection-panel-heading">
      <div className="reflection-panel__header">
        <div>
          <p className="eyebrow">从评分走向自己的判断</p>
          <h2 id="reflection-panel-heading">学生解读</h2>
        </div>
        <span>应答 {responseIndex + 1}</span>
      </div>
      <div className="reflection-panel__target">
        <span>解读对象</span>
        <strong>{anchor?.label ?? '当前应答整体'}</strong>
      </div>

      {visibleTurns.length ? (
        <ol className="reflection-panel__history" aria-label="已保存的解读">
          {visibleTurns.map((turn) => (
            <li key={turn.assistantMessageId}>
              <div className="reflection-panel__question">
                <span>我的判断</span>
                <p>{turn.question}</p>
              </div>
              <div className="reflection-panel__answer">
                <span>AI 回应与追问</span>
                <p>{turn.answer}</p>
              </div>
              <time dateTime={turn.createdAt}>{displayTime(turn.createdAt)}</time>
            </li>
          ))}
        </ol>
      ) : available ? <p className="reflection-panel__empty">还没有保存的解读。先写下你的判断，再对照回应继续思考。</p> : null}

      {available ? (
        <form className="reflection-panel__form" onSubmit={submitReflection} aria-busy={submitting}>
          <label htmlFor="reflection-draft">写下我的解读</label>
          <textarea
            id="reflection-draft"
            value={draft}
            onChange={(event) => {
              pendingRequestRef.current = null;
              setDraft(event.target.value);
              setError('');
            }}
            minLength={2}
            maxLength={1000}
            required
            readOnly={submitting}
            placeholder="先写你的判断，AI 会回应并追问，不会代写。可以指出你同意的评分，也可以说明你的不同理解。"
          />
          <div className="reflection-panel__form-footer">
            <span>{draft.length} / 1000</span>
            <button type="submit" disabled={submitting || draft.trim().length < 2}>
              {submitting ? '提交中…' : '提交解读'}
            </button>
          </div>
          {error ? <p className="reflection-panel__error" role="alert">{error}</p> : null}
        </form>
      ) : <p className="reflection-panel__unavailable">这份旧报告未保存可用于解读的应答内容。</p>}
    </section>
  );
}
