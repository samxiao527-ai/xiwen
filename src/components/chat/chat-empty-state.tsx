'use client';

import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { ExamplePrompt } from '@/components/ui/chat-primitives';

const EXAMPLES = [
  '生成一份 Paper 1 详细报告',
  '对照标准分析这个段落',
  '比较多篇作文的共性问题',
  '结合作品证据回答一个问题',
];

export function ChatWelcome() {
  return (
    <div className="chat-empty__intro">
      <p className="chat-empty__eyebrow">IB 中文 A · 写作反馈</p>
      <h1 className="chat-greeting">今天想分析什么？</h1>
      <p className="chat-intro">粘贴作文、上传文件，或直接提问。反馈会关联评分标准与原文证据。</p>
    </div>
  );
}

export function ChatExamples({ onChoose }: { onChoose: (example: string) => void }) {
  return (
    <div className="chat-empty__examples">
      <p className="chat-guide-title">你可以这样开始</p>
      <ol className="chat-examples">
        {EXAMPLES.map((example) => (
          <li key={example}>
            <ExamplePrompt onClick={() => onChoose(example)}>
              <span>{example}</span>
              <ArrowUpRight size={15} strokeWidth={1.7} aria-hidden="true" />
            </ExamplePrompt>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Standalone composition retained for static rendering and design previews. */
export function ChatEmptyState({
  onChoose,
  children,
}: {
  onChoose: (example: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="chat-empty">
      <ChatWelcome />
      {children ? <div className="chat-empty__composer">{children}</div> : null}
      <ChatExamples onChoose={onChoose} />
    </div>
  );
}
