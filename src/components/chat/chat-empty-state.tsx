'use client';

import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ExamplePrompt } from '@/components/ui/chat-primitives';

const EXAMPLES = [
  '生成一份 Paper 1 详细报告',
  '对照标准分析这个段落',
  '比较多篇作文的共性问题',
  '结合作品证据回答一个问题',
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
      <h1 className="chat-greeting">从文本开始，建立可验证的修改路径。</h1>
      <p className="chat-intro">
        提问、粘贴作文或上传文件。析文将评分标准、原文证据与下一步修改放在同一工作流中，让反馈可以核查，也可以继续推进。
      </p>
      <p className="chat-system-line" aria-label="产品能力">
        <span>RUBRIC LINKED</span><span>EVIDENCE MAPPED</span><span>VERSION READY</span>
      </p>
      <p className="chat-guide-title">选择一个任务入口</p>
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
