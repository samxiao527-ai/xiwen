'use client';

import { useRef, useState } from 'react';
import type { Citation } from '@/lib/knowledge/types';
import type { ParagraphFeedback as ParagraphFeedbackData, QaResult } from '@/lib/qa/schema';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { Button } from '@/components/ui/button';
import { CitationDrawer } from '@/components/citation-drawer';
import { ParagraphFeedback } from '@/components/paragraph-feedback';
import { StatusMessage } from '@/components/ui/status-message';
import { UploadField } from '@/components/upload-field';

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  paragraphFeedback?: ParagraphFeedbackData | null;
}

export function QaThread({ initialConversationId, initialMessages }: { initialConversationId?: string; initialMessages: ThreadMessage[] }) {
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [messages, setMessages] = useState(initialMessages);
  const [question, setQuestion] = useState('');
  const [paragraph, setParagraph] = useState('');
  const [showParagraph, setShowParagraph] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [citation, setCitation] = useState<Citation | null>(null);
  const lastCompositionEnd = useRef<number | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || loading) return;
    setLoading(true);
    setError('');
    const currentQuestion = question;
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', content: currentQuestion, citations: [] }]);
    try {
      const response = await fetch('/api/ask', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId, question: currentQuestion, paragraph: showParagraph ? paragraph : undefined }),
      });
      const result = await response.json() as QaResult & { error?: string };
      if (!response.ok) throw new Error(result.error ?? '答疑失败，请重试。');
      setConversationId(result.conversationId);
      setMessages((current) => [...current, {
        id: result.messageId,
        role: 'assistant',
        content: result.kind === 'refusal' ? result.message : result.claims.map((claim) => claim.text).join('\n\n'),
        citations: result.claims.flatMap((claim) => claim.citations),
        paragraphFeedback: result.paragraphFeedback,
      }]);
      setQuestion('');
    } catch (cause) {
      setError(toUserErrorMessage(cause, 'operation'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="qa-layout">
      <section className="qa-thread" aria-label="答疑对话">
        {messages.length === 0 ? (
          <div className="empty-state qa-empty">
            <h2>从一个写作卡点开始</h2>
            <p>例如：“文本分析中的作者意图要怎么写进段落？”</p>
          </div>
        ) : (
          <ol className="message-list">
            {messages.map((message) => (
              <li className={`message message-${message.role}`} key={message.id}>
                <span className="message-role">{message.role === 'user' ? '你' : '析文'}</span>
                <div className="message-content">
                  <p>{message.content}</p>
                  {message.citations.length ? (
                    <div className="citation-links">
                      {message.citations.map((item) => <button type="button" key={`${message.id}-${item.chunkId}`} onClick={() => setCitation(item)}>出处：第 {item.pageStart}{item.pageEnd !== item.pageStart ? `–${item.pageEnd}` : ''} 页</button>)}
                    </div>
                  ) : null}
                  {message.paragraphFeedback ? <ParagraphFeedback feedback={message.paragraphFeedback} /> : null}
                </div>
              </li>
            ))}
          </ol>
        )}
        {loading ? <div className="qa-loading" role="status"><progress aria-label="正在回答" />正在理解问题并组织回答…</div> : null}
        {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
      </section>

      <form className="qa-composer" onSubmit={submit} aria-labelledby="qa-form-heading">
        <h2 id="qa-form-heading" className="visually-hidden">提出中文 A 问题</h2>
        <div className="field">
          <label htmlFor="qa-question">你的问题</label>
          <textarea
            id="qa-question"
            name="question"
            required
            minLength={2}
            maxLength={4_000}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onCompositionEnd={(event) => { lastCompositionEnd.current = event.timeStamp; }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey) return;
              event.preventDefault();
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (lastCompositionEnd.current !== null && Math.abs(event.timeStamp - lastCompositionEnd.current) < 50) return;
              event.currentTarget.form?.requestSubmit();
            }}
            placeholder="输入一个关于文本分析、比较论文或写作结构的问题…"
          />
        </div>
        <Button variant="quiet" aria-expanded={showParagraph} aria-controls="paragraph-panel" onClick={() => setShowParagraph((value) => !value)}>贴一段自己的文字</Button>
        {showParagraph ? (
          <div className="field" id="paragraph-panel">
            <label htmlFor="qa-paragraph">我的分析段落</label>
            <textarea id="qa-paragraph" name="paragraph" minLength={10} maxLength={10_000} required value={paragraph} onChange={(event) => setParagraph(event.target.value)} placeholder="粘贴自己写的段落，获取结合当前知识点的现场点评。" />
            <UploadField id="qa-paragraph-upload" label="上传段落文件或照片" hint="支持 TXT、MD、DOCX、PDF 与 JPG、PNG、GIF、WEBP 图片，最大 5 MiB；内容将填入上方文本框。" onText={setParagraph} />
          </div>
        ) : null}
        <div className="qa-submit-row">
          <p>Enter 发送 · Shift + Enter 换行<br />需要核查资料时会自动检索并附出处，其他问题直接回答。</p>
          <Button type="submit" disabled={loading}>{loading ? '正在回答…' : '发送问题'}</Button>
        </div>
      </form>
      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />
    </div>
  );
}
