import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageList, type ChatMessage } from '@/components/chat/message-list';
import {
  normalizeQaPresentation,
  qaPresentationMarkdown,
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
      blocks: [block(`作者通过反复出现的意象，把读者的注意力一步步引向主题。${'这是一段用于验证长回答展开规则的内容。'.repeat(20)}`)],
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

describe('结构化层级 normalize 与 Markdown 摊平', () => {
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

  it('摊平成普通 Markdown：摘要首段、要点无序列表、分节三级标题加段落', () => {
    const markdown = qaPresentationMarkdown(shortPresentation);
    expect(markdown.startsWith('先把作者的选择和读者感受连起来，再回到具体词句。')).toBe(true);
    expect(markdown).toContain('- 点明手法或结构选择。\n- 解释这个选择怎样引导读者。');
    expect(markdown).toContain('### 可直接套用的段落骨架');
    expect(markdown).toContain('### 一个例子');
    expect(markdown).not.toContain('结论');
  });

  it('保留 blocks 内的 Markdown 加粗、无序/有序列表，并去掉 keyPoints 自带的前缀', () => {
    const structured: QaPresentation = {
      summary: block('分析广告要抓住**目的、受众、语境**三个前提。'),
      keyPoints: [block('- **目的：** 先判断广告想改变什么。'), block('1. **受众：** 明确说给谁听。')],
      sections: [{
        heading: '第 1 步：拆三层',
        blocks: [
          block('- **信息层：** 它说了什么？\n- **结构层：** 它怎么说的？'),
          block('1. **问题—解决：** 先痛点再方案。\n2. **对比：** 用前/用后。'),
        ],
      }],
    };
    const markdown = qaPresentationMarkdown(structured);
    expect(markdown).toContain('### 第 1 步：拆三层');
    expect(markdown).toContain('- **目的：** 先判断广告想改变什么。');
    expect(markdown).toContain('- **受众：** 明确说给谁听。');
    expect(markdown).not.toContain('- - ');
    expect(markdown).toContain('- **信息层：** 它说了什么？\n- **结构层：** 它怎么说的？');
    expect(markdown).toContain('1. **问题—解决：** 先痛点再方案。\n2. **对比：** 用前/用后。');
  });
});

describe('答疑回复渲染：普通 Markdown + 打字机，无结论框、无折叠、无出处', () => {
  it('短回答渲染普通段落、列表和小标题，不出现渐变结论框与折叠按钮', () => {
    const html = renderMessage({
      id: 's1',
      role: 'assistant',
      content: '旧版拼接文本不应优先展示',
      citations: [{
        chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 60, pageEnd: 61,
        excerpt: '重点和组织', kind: 'official_guide',
      }],
      structured: { qa: { presentation: shortPresentation } },
    });

    expect(html).toContain('assistant-markdown');
    expect(html).not.toContain('assistant-structured');
    expect(html).not.toContain('answer-brief');
    expect(html).not.toContain('answer-keypoints');
    expect(html).not.toContain('answer-section');
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('>结论<');
    expect(html).not.toContain('旧版拼接文本不应优先展示');
    expect(html).toContain(shortPresentation.summary.text);
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>点明手法或结构选择。</li>');
    expect(html).toContain('<h3>可直接套用的段落骨架</h3>');
    expect(html).toContain('<h3>一个例子</h3>');
    expect(html).toContain('点明手法，引用原文，再解释效果与意图。');
    expect(html).toContain('作者反复写“冷”，让读者感到人物与城市的疏离。');
    expect(html).not.toContain('message-citations');
    expect(html).not.toContain('citation-links');
    expect(html).not.toContain('出处 1');
    expect(html).not.toContain('citation-dialog');
    expect(html).not.toContain('stream-cursor');
  });

  it('长回答全部分节直接展开，没有折叠隐藏面板', () => {
    const html = renderMessage({
      id: 's2',
      role: 'assistant',
      content: '旧版拼接文本',
      citations: [],
      structured: { qa: { presentation: longPresentation } },
    });

    expect(html).toContain('判断依据');
    expect(html).toContain('具体做法');
    expect(html).toContain('先引用原文的关键词');
    expect(html).not.toContain('answer-section__panel');
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('answer-section');
    expect(html).not.toContain('answer-brief');
    expect(html).not.toContain('>结论<');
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

  it('分节内容里的加粗关键词、有序/无序列表按 Markdown 渲染', () => {
    const structured: QaPresentation = {
      summary: block('先判断广告想改变什么。'),
      keyPoints: [block('**目的：** 促销还是改变观念。')],
      sections: [{
        heading: '第 1 步：拆三层',
        blocks: [
          block('- **信息层：** 它说了什么？\n- **结构层：** 它怎么说的？'),
          block('1. **问题—解决：** 先痛点再方案。\n2. **对比：** 用前/用后。'),
        ],
      }],
    };
    const html = renderMessage({
      id: 's6', role: 'assistant', content: '旧文本', citations: [],
      structured: { qa: { presentation: structured } },
    });
    expect(html).toContain('<h3>第 1 步：拆三层</h3>');
    expect(html).toContain('<strong>信息层：</strong>');
    expect(html).toContain('<strong>结构层：</strong>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<strong>问题—解决：</strong>');
    expect(html).toContain('<li><strong>目的：</strong> 促销还是改变观念。</li>');
    expect(html).not.toContain('answer-brief');
    expect(html).not.toContain('aria-expanded');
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

  it('新到达的回复走原打字机路径：SSR 初始为完整 Markdown，动画在浏览器 effect 中开始', () => {
    const html = renderMessage({
      id: 's5',
      role: 'assistant',
      content: '旧版拼接文本',
      citations: [],
      shouldAnimate: true,
      structured: { qa: { presentation: shortPresentation } },
    });
    expect(html).toContain('assistant-markdown');
    expect(html).toContain(shortPresentation.summary.text);
    expect(html).not.toContain('is-revealing');
    expect(html).not.toContain('answer-brief');
    expect(html).not.toContain('aria-expanded');
  });
});
