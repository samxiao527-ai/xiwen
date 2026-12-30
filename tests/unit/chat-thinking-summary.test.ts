import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageList, type ChatMessage } from '@/components/chat/message-list';

function renderMessage(message: ChatMessage) {
  return renderToStaticMarkup(createElement(MessageList, {
    messages: [message],
    onRetry: () => {},
    onSendText: () => {},
  }));
}

describe('答疑结果与资料呈现', () => {
  it('实时回答不展示思考摘要，保留完整答案，不展示出处入口', () => {
    const legacyMessage = {
      id: 'a1', role: 'assistant', content: '先明确中心论点，再组织段落证据。',
      thinking: ['先确定论证重点', '再安排原文证据与修改顺序'],
      shouldAnimate: true,
      citations: [{
        chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 60, pageEnd: 61,
        excerpt: '重点和组织', kind: 'official_guide',
      }],
    } as unknown as ChatMessage;
    const html = renderMessage(legacyMessage);

    expect(html).not.toContain('思考摘要');
    expect(html).not.toContain('assistant-thinking-summary');
    expect(html).not.toContain('先确定论证重点');
    expect(html).toContain('先明确中心论点，再组织段落证据。');
    expect(html).not.toContain('stream-cursor');
    expect(html).not.toContain('reference-chip');
    expect(html).not.toContain('aria-label="出处 1：《官方指南》第 60–61 页"');
    expect(html).not.toContain('>出处 1</button>');
    expect(html).not.toContain('message-citations');
    expect(html).not.toContain('citation-dialog');
    expect(html).not.toContain('class="citation-links');
  });

  it('历史结构化内容中的旧思考摘要被忽略', () => {
    const historical = {
      id: 'a2', role: 'assistant', content: '历史回答', citations: [],
      structured: { qa: { thinking: ['先核对题目要求与文本证据。'] } },
    } as unknown as ChatMessage;
    const html = renderMessage(historical);

    expect(html).toContain('历史回答');
    expect(html).not.toContain('思考摘要');
    expect(html).not.toContain('先核对题目要求与文本证据。');
    expect(html).not.toContain('assistant-thinking-summary');
  });
});
