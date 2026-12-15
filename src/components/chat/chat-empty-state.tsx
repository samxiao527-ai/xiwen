'use client';

import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ExamplePrompt } from '@/components/ui/chat-primitives';

const EXAMPLES = [
  '批改我的 Paper 1',
  '分析这个段落',
  '我最近作文的共性问题',
  '作者意图怎么写进分析',
];

function InteractiveMatrix() {
  const [pulse, setPulse] = useState(0);

  return (
    <button
      type="button"
      className="matrix-interactive"
      aria-label="播放 Matrix 动效"
      data-pulse={pulse}
      onClick={() => setPulse((current) => current + 1)}
    >
      <span
        key={`ripple-${pulse}`}
        className={`matrix-interactive__ripple${pulse ? ' is-pulsing' : ''}`}
        aria-hidden="true"
      />
      <span
        key={`mark-${pulse}`}
        className={`matrix-interactive__mark${pulse ? ' is-pulsing' : ''}`}
        aria-hidden="true"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <span key={index} className={`matrix-tile matrix-tile-${index + 1}`} />
        ))}
      </span>
    </button>
  );
}

export function ChatEmptyState({ onChoose }: { onChoose: (example: string) => void }) {
  return (
    <div className="chat-empty">
      <InteractiveMatrix />
      <h1 className="chat-greeting">今天想解决什么写作问题？</h1>
      <p className="chat-intro">
        可以直接提问、粘贴作文或段落，也可以上传文件。<br />
        反馈会连接评分标准、原文证据与下一步修改。
      </p>
      <p className="chat-guide-title">你可以这样开始</p>
      <ol className="chat-examples">
        {EXAMPLES.map((example) => (
          <li key={example}>
            <ExamplePrompt onClick={() => onChoose(example)}>
              <span>{example}</span>
              <ArrowUpRight size={16} strokeWidth={1.8} aria-hidden="true" />
            </ExamplePrompt>
          </li>
        ))}
      </ol>
    </div>
  );
}
