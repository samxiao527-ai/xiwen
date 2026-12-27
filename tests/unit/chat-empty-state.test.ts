import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatEmptyState, STARTER_PROMPTS } from '@/components/chat/chat-empty-state';

describe('ChatEmptyState', () => {
  it('renders a direct greeting and four starter cards with titles, hints and concrete prompts', () => {
    const html = renderToStaticMarkup(createElement(ChatEmptyState, { onChoose: () => {} }));

    expect(html).toContain('今天想分析什么');
    expect(html).not.toContain('今天想分析什么？');
    expect(html).not.toContain('粘贴作文、上传文件，或直接提问。反馈会关联评分标准与原文证据。');
    expect(html).toContain('你可以这样开始');
    expect(html).toContain('chat-empty__examples');
    expect(html.match(/class="example-prompt"/g)).toHaveLength(4);
    expect(html.match(/class="example-prompt__meta"/g)).toHaveLength(4);
    for (const item of STARTER_PROMPTS) {
      expect(html).toContain(item.title);
      expect(html).toContain(item.meta);
      expect(item.prompt.length).toBeGreaterThan(item.title.length);
    }
    expect(STARTER_PROMPTS.map((item) => item.meta.split(' · ')[1])).toEqual(['A–C', 'B/C', '全维度', 'C/D']);
    expect(html).not.toContain('matrix-interactive');
    expect(html).not.toContain('chat-system-line');
    expect(html).not.toContain('展开全部能力');
    expect(html).not.toContain('chat-capability-details');
  });
});
