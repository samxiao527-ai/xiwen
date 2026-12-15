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

describe('答疑思考摘要与资料隐藏', () => {
  it('在回答上方展示模型摘要，但不展示任何参考资料界面', () => {
    const html = renderMessage({
      id: 'a1', role: 'assistant', content: '先明确中心论点，再组织段落证据。',
      thinking: ['先确定论证重点', '再安排原文证据与修改顺序'],
      citations: [{
        chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 60, pageEnd: 61,
        excerpt: '重点和组织', kind: 'official_guide',
      }],
    });

    expect(html).toContain('思考摘要');
    expect(html).toContain('先确定论证重点');
    expect(html.indexOf('思考摘要')).toBeLessThan(html.indexOf('先明确中心论点'));
    expect(html).not.toContain('参考资料');
    expect(html).not.toContain('reference-chip');
    expect(html).not.toContain('官方指南');
  });

  it('可从历史结构化内容读取摘要，空摘要时不渲染区域', () => {
    const historical = renderMessage({
      id: 'a2', role: 'assistant', content: '历史回答', citations: [],
      structured: { qa: { thinking: ['先核对题目要求与文本证据。'] } },
    });
    expect(historical).toContain('先核对题目要求与文本证据。');

    const empty = renderMessage({ id: 'a3', role: 'assistant', content: '旧回答', citations: [] });
    expect(empty).not.toContain('思考摘要');
  });
});
