import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PendingMessage } from '@/components/chat/message-list';
import { reduceChatStages, type ChatPendingStage } from '@/components/chat/pending-stages';

describe('真实答疑等待阶段', () => {
  it('只更新实际收到的阶段，不按时间推进', () => {
    expect(reduceChatStages([], { stage: 'retrieving', state: 'started' })).toEqual([
      { stage: 'retrieving', state: 'started' },
    ]);
    expect(reduceChatStages(
      [{ stage: 'retrieving', state: 'started' }],
      { stage: 'retrieving', state: 'completed' },
    )).toEqual([{ stage: 'retrieving', state: 'completed' }]);
  });

  it('没有事件时显示中性等待，实际阶段到达后显示真实状态', () => {
    const waiting = renderToStaticMarkup(createElement(PendingMessage, { stages: [] }));
    expect(waiting).toContain('正在等待回复');
    expect(waiting).not.toContain('查看分析过程');
    expect(waiting).not.toContain('深读文本');

    const stages: ChatPendingStage[] = [
      { stage: 'understanding', state: 'completed' },
      { stage: 'retrieving', state: 'started' },
    ];
    const html = renderToStaticMarkup(createElement(PendingMessage, { stages }));
    expect(html).toContain('已理解问题');
    expect(html).toContain('正在检索资料');
    expect(html).not.toContain('组织学习反馈');
    expect(html).not.toContain('查看分析过程');
    expect(html).not.toContain('深读文本');
  });
});
