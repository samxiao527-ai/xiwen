import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';

describe('ChatEmptyState', () => {
  it('renders the Matrix entry and four prompts without the retired capability disclosure', () => {
    const html = renderToStaticMarkup(createElement(ChatEmptyState, { onChoose: () => {} }));

    expect(html).toContain('aria-label="播放 Matrix 动效"');
    expect(html).toContain('data-pulse="0"');
    expect(html.match(/class="matrix-tile /g)).toHaveLength(6);
    expect(html.match(/class="example-prompt"/g)).toHaveLength(4);
    expect(html).toContain('今天想解决什么写作问题？');
    expect(html).not.toContain('展开全部能力');
    expect(html).not.toContain('chat-capability-details');
  });
});
