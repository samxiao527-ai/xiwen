'use client';

import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';

export const STARTER_PROMPTS = [
  {
    title: '生成一份 Paper 1 详细报告',
    meta: '逐项拆解结构、立意与论证 · A–C',
    prompt: '请按 IB 中文 A Paper 1 标准为我生成一份详细批改报告。',
  },
  {
    title: '对照标准分析这个段落',
    meta: '检查修辞、语境与扣题度 · B/C',
    prompt: '请对照评分标准逐句分析我接下来粘贴的段落。',
  },
  {
    title: '比较多篇作文的共性问题',
    meta: '汇总高频失分点与改进优先级 · 全维度',
    prompt: '请对比我上传的多篇作文，列出共性短板与修改顺序。',
  },
  {
    title: '结合作品证据回答一个问题',
    meta: '定位引文并核对阐释深度 · C/D',
    prompt: '请结合文本证据回答我的问题，并标出论证薄弱处。',
  },
] as const;

export function ChatWelcome() {
  return (
    <div className="chat-empty__intro">
      <p className="chat-empty__eyebrow">IB 中文 A · 写作反馈</p>
      <h1 className="chat-greeting">今天想分析什么</h1>
    </div>
  );
}

export function ChatExamples({ onChoose }: { onChoose: (example: string) => void }) {
  return (
    <div className="chat-empty__examples">
      <p className="chat-guide-title" id="chat-starter-prompts-title">你可以这样开始</p>
      <ul className="chat-examples" aria-labelledby="chat-starter-prompts-title">
        {STARTER_PROMPTS.map((item) => (
          <li key={item.title}>
            <button
              type="button"
              className="example-prompt"
              onClick={() => onChoose(item.prompt)}
            >
              <span className="example-prompt__head">
                <span className="example-prompt__title">{item.title}</span>
                <ArrowUpRight className="example-prompt__arrow" size={15} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <span className="example-prompt__meta">{item.meta}</span>
            </button>
          </li>
        ))}
      </ul>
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
