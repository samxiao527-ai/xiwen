import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageList, type ChatMessage } from '@/components/chat/message-list';
import {
  normalizeQaPresentation,
  QA_COLLAPSE_CHAR_THRESHOLD,
  qaPresentationCharCount,
  shouldCollapseQaPresentation,
  type QaPresentation,
} from '@/lib/qa/presentation';

function block(text: string) {
  return { text, citations: [] };
}

const shortPresentation: QaPresentation = {
  summary: block('先把作者的选择和读者感受连起来，再回到具体词句。'),
  keyPoints: [block('点明手法或结构选择。'), block('解释这个选择怎样引导读者。')],
  sections: [
    { heading: '可直接套用的段落骨架', blocks: [block('点明手法，引用原文，再解释效果与意图。')] },
    { heading: '一个例子', blocks: [block('作者反复写“冷”，让读者感到人物与城市的疏离。')] },
  ],
};

const longPresentation: QaPresentation = {
  summary: block('先把作者的选择和读者感受连起来，再回到具体词句。'),
  keyPoints: [block('点明手法或结构选择。'), block('解释这个选择怎样引导读者。')],
  sections: [
    {
      heading: '判断依据',
      blocks: [block(`作者通过反复出现的意象，把读者的注意力一步步引向主题。${'这是一段用于验证长回答折叠规则的展开内容。'.repeat(20)}`)],
    },
    {
      heading: '具体做法',
      blocks: [block('先引用原文的关键词，再说明它让读者产生了怎样的理解。')],
    },
  ],
};

function renderMessage(message: ChatMessage) {
  return renderToStaticMarkup(createElement(MessageList, {
    messages: [message],
    onRetry: () => {},
    onSendText: () => {},
  }));
}

describe('结构化层级 normalize 与折叠规则', () => {
  it('校验并规范化 summary / keyPoints / sections', () => {
    const normalized = normalizeQaPresentation({
      summary: { text: '结论。', citations: [] },
      keyPoints: [{ text: '要点。', citations: [] }],
      sections: [{ heading: '分节', blocks: [{ text: '正文。', citations: [] }] }],
    });
    expect(normalized).toEqual({
      summary: { text: '结论。', citations: [] },
      keyPoints: [{ text: '要点。', citations: [] }],
      sections: [{ heading: '分节', blocks: [{ text: '正文。', citations: [] }] }],
    });
  });

  it('结构不合法时返回 undefined，前端可退回 Markdown 渲染', () => {
    expect(normalizeQaPresentation(undefined)).toBeUndefined();
    expect(normalizeQaPresentation({ summary: { text: '结论' }, sections: [] })).toBeUndefined();
    expect(normalizeQaPresentation({ summary: { text: '' }, sections: [{ heading: '节', blocks: [{ text: '正文' }] }] })).toBeUndefined();
    expect(normalizeQaPresentation({ summary: { text: '结论' }, sections: [{ heading: '节', blocks: [] }] })).toBeUndefined();
    expect(normalizeQaPresentation({ summary: { text: '结论' }, keyPoints: '要点', sections: [{ heading: '节', blocks: [{ text: '正文' }] }] })).toBeUndefined();
  });

  it('不超过 400 字或只有一节时全部展开；超过阈值且多节时自动折叠后续分节', () => {
    expect(qaPresentationCharCount(shortPresentation)).toBeLessThanOrEqual(QA_COLLAPSE_CHAR_THRESHOLD);
    expect(shouldCollapseQaPresentation(shortPresentation)).toBe(false);
    expect(qaPresentationCharCount(longPresentation)).toBeGreaterThan(QA_COLLAPSE_CHAR_THRESHOLD);
    expect(shouldCollapseQaPresentation(longPresentation)).toBe(true);
    expect(shouldCollapseQaPresentation({
      summary: block('长'.repeat(500)),
      keyPoints: [],
      sections: [{ heading: '只有一节', blocks: [block('内容')] }],
    })).toBe(false);
  });
});

describe('结构化回复渲染', () => {
  it('短回答渲染结论卡、要点列表和全部分节，默认全部展开', () => {
    const html = renderMessage({
      id: 's1',
      role: 'assistant',
      content: '旧版拼接文本不应优先展示',
      citations: [],
      structured: { qa: { presentation: shortPresentation } },
    });

    expect(html).toContain('assistant-structured');
    expect(html).toContain('answer-brief');
    expect(html).toContain('结论');
    expect(html).toContain(shortPresentation.summary.text);
    expect(html).toContain('answer-keypoints');
    expect(html).toContain('点明手法或结构选择。');
    expect(html).toContain('可直接套用的段落骨架');
    expect(html).toContain('一个例子');
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
    expect(html).not.toContain('aria-expanded="false"');
    expect(html).not.toContain('answer-section__panel" hidden=""');
    expect(html).not.toContain('旧版拼接文本不应优先展示');
    expect(html).not.toContain('stream-cursor');
  });

  it('长回答默认只展开第一节，其余分节折叠但仍保留标题可展开回看', () => {
    const html = renderMessage({
      id: 's2',
      role: 'assistant',
      content: '旧版拼接文本',
      citations: [],
      structured: { qa: { presentation: longPresentation } },
    });

    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(html).toContain('判断依据');
    expect(html).toContain('具体做法');
    expect(html).toContain('answer-section__panel" hidden=""');
    // 折叠分节的内容仍在 DOM 中，展开后无需重新请求。
    expect(html).toContain('先引用原文的关键词');
  });

  it('presentation 格式异常时退回原 Markdown 正文，不丢回答', () => {
    const html = renderMessage({
      id: 's3',
      role: 'assistant',
      content: '这是旧格式的完整回答。',
      citations: [],
      structured: { qa: { presentation: { summary: '坏数据', sections: [] } } },
    });
    expect(html).not.toContain('assistant-structured');
    expect(html).toContain('assistant-markdown');
    expect(html).toContain('这是旧格式的完整回答。');
  });

  it('历史结构化消息直接完整呈现，不重播渐显或输出光标', () => {
    const html = renderMessage({
      id: 's4',
      role: 'assistant',
      content: '旧版拼接文本',
      citations: [],
      structured: { qa: { presentation: shortPresentation } },
    });
    expect(html).not.toContain('is-revealing');
    expect(html).not.toContain('stream-cursor');
  });
});
