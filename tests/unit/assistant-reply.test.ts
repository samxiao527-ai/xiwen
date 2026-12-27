import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantThinking, formatThinkingDuration } from '@/components/chat/thinking-process';
import { MessageList, PendingMessage, type ChatMessage } from '@/components/chat/message-list';
import {
  attachReplyTrace,
  createReplyTraceRecorder,
  normalizeReplyTrace,
  REPLY_TRACE_VERSION,
  type ReplyTrace,
} from '@/lib/chat/reply-trace';
import { getRevealPlan, revealDelayFor } from '@/lib/chat/reveal';

const TRACE: ReplyTrace = {
  version: REPLY_TRACE_VERSION,
  durationMs: 2400,
  steps: [
    { stage: 'understanding', state: 'completed', durationMs: 400 },
    { stage: 'retrieving', state: 'completed', durationMs: 600 },
    { stage: 'generating', state: 'completed', durationMs: 1200 },
  ],
};

function renderMessage(message: ChatMessage, extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(MessageList, {
    messages: [message],
    onRetry: () => {},
    onSendText: () => {},
    ...extra,
  }));
}

describe('真实阶段轨迹 reply-trace', () => {
  it('按真实起止时间记录各阶段耗时与总用时', () => {
    let now = 1_000;
    const recorder = createReplyTraceRecorder(() => now);
    recorder.record({ stage: 'understanding', state: 'started' });
    now += 400;
    recorder.record({ stage: 'understanding', state: 'completed' });
    recorder.record({ stage: 'generating', state: 'started' });
    now += 500;
    recorder.record({ stage: 'generating', state: 'completed' });
    now += 100;

    expect(recorder.snapshot()).toEqual({
      version: REPLY_TRACE_VERSION,
      durationMs: 1_000,
      steps: [
        { stage: 'understanding', state: 'completed', durationMs: 400 },
        { stage: 'generating', state: 'completed', durationMs: 500 },
      ],
    });
  });

  it('重试同一阶段时保持阶段顺序并重新计时', () => {
    let now = 0;
    const recorder = createReplyTraceRecorder(() => now);
    recorder.record({ stage: 'generating', state: 'started' });
    now = 300;
    recorder.record({ stage: 'generating', state: 'completed' });
    now = 350;
    recorder.record({ stage: 'generating', state: 'started' });
    now = 650;
    recorder.record({ stage: 'generating', state: 'completed' });

    expect(recorder.snapshot().steps).toEqual([
      { stage: 'generating', state: 'completed', durationMs: 300 },
    ]);
  });

  it('非法或空轨迹降级为 undefined，不渲染思考过程', () => {
    expect(normalizeReplyTrace(undefined)).toBeUndefined();
    expect(normalizeReplyTrace({ durationMs: -1, steps: [] })).toBeUndefined();
    expect(normalizeReplyTrace({ durationMs: 10, steps: [{ stage: 'thinking', state: 'started' }] })).toBeUndefined();
    expect(normalizeReplyTrace({ durationMs: 10, steps: [{ stage: 'generating', state: 'paused' }] })).toBeUndefined();
    expect(normalizeReplyTrace({
      durationMs: '10',
      steps: [{ stage: 'generating', state: 'completed' }],
    })).toBeUndefined();
  });

  it('只把轨迹挂到真实答疑回复的 structured.qa 上', () => {
    const qaDecision = {
      kind: 'reply',
      message: '回答',
      structured: { qa: { kind: 'answer', claims: [] } },
    };
    const traced = attachReplyTrace(qaDecision, TRACE);
    expect((traced.structured.qa as { trace?: ReplyTrace }).trace).toEqual(TRACE);
    expect((qaDecision.structured.qa as { trace?: ReplyTrace }).trace).toBeUndefined();

    const nonQa = { kind: 'reply', message: '介绍', structured: { reportHandoff: true } };
    expect(attachReplyTrace(nonQa, TRACE)).toBe(nonQa);
    const clarification = { kind: 'clarification', message: '请补充', structured: { qa: { kind: 'answer' } } };
    expect(attachReplyTrace(clarification, TRACE)).toBe(clarification);
    expect(attachReplyTrace(qaDecision, { ...TRACE, steps: [] })).toBe(qaDecision);
  });
});

describe('思考过程区 AssistantThinking', () => {
  it('耗时格式化覆盖亚秒、秒与分钟', () => {
    expect(formatThinkingDuration(0)).toBe('0.0 秒');
    expect(formatThinkingDuration(650)).toBe('0.7 秒');
    expect(formatThinkingDuration(2400)).toBe('2.4 秒');
    expect(formatThinkingDuration(60_000)).toBe('1 分 0 秒');
    expect(formatThinkingDuration(125_000)).toBe('2 分 5 秒');
    expect(formatThinkingDuration(Number.NaN)).toBe('0.0 秒');
  });

  it('进行中默认展开，只展示真实到达的阶段并带流光与旋转标记', () => {
    const waiting = renderToStaticMarkup(createElement(AssistantThinking, { steps: [], live: true }));
    expect(waiting).toContain('正在思考');
    expect(waiting).toContain('正在等待回复');
    expect(waiting).toContain('aria-expanded="true"');
    expect(waiting).toContain('is-live');
    expect(waiting).not.toContain('已理解问题');
    expect(waiting).not.toContain('已完成资料检索');

    const live = renderToStaticMarkup(createElement(AssistantThinking, {
      steps: [
        { stage: 'understanding', state: 'completed' },
        { stage: 'retrieving', state: 'started' },
      ],
      live: true,
      startedAt: Date.now() - 500,
    }));
    expect(live).toContain('已理解问题');
    expect(live).toContain('正在检索资料');
    expect(live).not.toContain('正在生成回答');
    expect(live).toContain('thinking-spinner');
    expect(live).toContain('用时');
  });

  it('完成后默认收起为一行摘要，可展开回看各阶段与耗时', () => {
    const html = renderToStaticMarkup(createElement(AssistantThinking, {
      steps: TRACE.steps,
      durationMs: TRACE.durationMs,
    }));
    expect(html).toContain('已完成思考');
    expect(html).toContain('用时 2.4 秒');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('lucide-sparkles');
    expect(html).toContain('lucide-chevron-down');
    expect(html).toContain('assistant-thinking__panel" hidden=""');
    expect(html).toContain('已理解问题');
    expect(html).toContain('已完成资料检索');
    expect(html).toContain('回答已生成');
    expect(html).toContain('0.4 秒');
    expect(html).toContain('1.2 秒');
    expect(html).not.toContain('is-live');
  });

  it('等待中的消息用思考过程区替换旧的进度条', () => {
    const html = renderToStaticMarkup(createElement(PendingMessage, {
      stages: [{ stage: 'generating', state: 'started' }],
      startedAt: Date.now(),
    }));
    expect(html).toContain('正在思考');
    expect(html).toContain('正在生成回答');
    expect(html).toContain('assistant-thinking');
    expect(html).not.toContain('assistant-progress-steps');
  });

  it('已完成但未跑完的阶段显示为未完成，不保留进行中旋转指示', () => {
    const html = renderToStaticMarkup(createElement(AssistantThinking, {
      steps: [
        { stage: 'understanding', state: 'completed', durationMs: 200 },
        { stage: 'retrieving', state: 'started' },
      ],
      durationMs: 900,
    }));
    expect(html).toContain('资料检索未完成');
    expect(html).toContain('is-stopped');
    expect(html).not.toContain('thinking-spinner');
    expect(html).not.toContain('正在检索资料');
  });
});

describe('回复 Markdown 排版', () => {
  const rich = [
    '## 段落结构',
    '',
    '先看**核心判断**，再补充证据。',
    '',
    '- 要点一',
    '- 要点二',
    '',
    '1. 第一步',
    '2. 第二步',
    '',
    '> 引用：作者的选择',
    '',
    '| 维度 | 表现 |',
    '| --- | --- |',
    '| 论点 | 清晰 |',
    '',
    '```ts',
    'const x = 1;',
    '```',
    '',
    '行内公式 $E = mc^2$ 。',
    '',
    '$$',
    '\\frac{a}{b} = c',
    '$$',
    '',
    '参考[官方指南](https://example.com/guide)。',
  ].join('\n');

  it('渲染标题、列表、表格、代码块、引用、链接与公式', () => {
    const html = renderMessage({ id: 'm1', role: 'assistant', content: rich, citations: [] });
    expect(html).toContain('<h2>段落结构</h2>');
    expect(html).toContain('<strong>核心判断</strong>');
    expect(html).toMatch(/<ul>[\s\S]*<li>要点一<\/li>/);
    expect(html).toMatch(/<ol>[\s\S]*<li>第一步<\/li>/);
    expect(html).toContain('<blockquote>');
    expect(html).toContain('class="md-table-wrap"');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>维度</th>');
    expect(html).toContain('md-code-block');
    expect(html).toContain('md-code-lang">ts<');
    expect(html).toContain('aria-label="复制代码"');
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
    expect(html).toContain('href="https://example.com/guide"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('历史回复和未播放动效的回复不出现输出光标', () => {
    const html = renderMessage({ id: 'm2', role: 'assistant', content: '历史回答。', citations: [] });
    expect(html).not.toContain('stream-cursor');
    expect(html).not.toContain('is-revealing');
    expect(html).not.toContain('assistant-thinking');
  });

  it('不解析模型输出里的原始 HTML，脚本标签只作为文本转义', () => {
    const html = renderMessage({
      id: 'm3',
      role: 'assistant',
      content: '<script>alert(1)</script>\n\n正常段落。',
      citations: [],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('正常段落。');
  });

  it('新到达的答疑回复在正文上方显示已收起的真实思考过程，历史消息没有轨迹时不伪造', () => {
    const liveHtml = renderMessage({
      id: 'm4',
      role: 'assistant',
      content: '回答正文。',
      citations: [],
      trace: TRACE,
    });
    expect(liveHtml).toContain('已完成思考');
    expect(liveHtml).toContain('用时 2.4 秒');
    expect(liveHtml).toContain('回答正文。');
    expect(liveHtml.indexOf('已完成思考')).toBeLessThan(liveHtml.indexOf('回答正文。'));

    const historyHtml = renderMessage({
      id: 'm5',
      role: 'assistant',
      content: '旧的历史回答。',
      citations: [],
    });
    expect(historyHtml).toContain('旧的历史回答。');
    expect(historyHtml).not.toContain('已完成思考');
  });

  it('刷新/重放后从历史 structured.qa.trace 恢复已收起的思考过程，且不重播输入动效', () => {
    const html = renderMessage({
      id: 'm6',
      role: 'assistant',
      content: '历史回答。',
      citations: [],
      structured: { qa: { kind: 'answer', trace: TRACE } },
    });
    expect(html).toContain('已完成思考');
    expect(html).toContain('用时 2.4 秒');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('stream-cursor');
    expect(html).not.toContain('is-revealing');

    const malformed = renderMessage({
      id: 'm7',
      role: 'assistant',
      content: '历史回答。',
      citations: [],
      structured: { qa: { kind: 'answer', trace: { durationMs: 'fast', steps: 'x' } } },
    });
    expect(malformed).not.toContain('assistant-thinking');
  });
});

describe('输出渐显节奏 reveal', () => {
  it('短回答逐字、长回答自适应每步字数，整体时长可控', () => {
    expect(getRevealPlan(20)).toEqual({ chunkSize: 1, intervalMs: 30 });
    expect(getRevealPlan(36)).toEqual({ chunkSize: 1, intervalMs: 25 });
    const long = getRevealPlan(900);
    expect(long.chunkSize).toBe(10);
    expect(long.intervalMs).toBe(28);
    expect(getRevealPlan(0).intervalMs).toBe(28);
  });

  it('句末、分句与换行处有呼吸停顿', () => {
    expect(revealDelayFor('。', 28)).toBe(100);
    expect(revealDelayFor('？', 28)).toBe(100);
    expect(revealDelayFor('，', 28)).toBe(52);
    expect(revealDelayFor('\n', 28)).toBe(76);
    expect(revealDelayFor('字', 28)).toBe(28);
  });
});
