import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';

describe('ChatEmptyState', () => {
  it('renders a direct greeting and four lightweight task prompts without decorative motion', () => {
    const html = renderToStaticMarkup(createElement(ChatEmptyState, { onChoose: () => {} }));

    expect(html).toContain('今天想分析什么？');
    expect(html).toContain('粘贴作文、上传文件，或直接提问。反馈会关联评分标准与原文证据。');
    expect(html).toContain('你可以这样开始');
    expect(html).toContain('chat-empty__examples');
    expect(html.match(/class="example-prompt"/g)).toHaveLength(4);
    expect(html).not.toContain('matrix-interactive');
    expect(html).not.toContain('chat-system-line');
    expect(html).not.toContain('展开全部能力');
    expect(html).not.toContain('chat-capability-details');
  });
});
