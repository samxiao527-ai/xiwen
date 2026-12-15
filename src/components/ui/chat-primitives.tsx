import { Keyboard } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { MatrixMark } from '@/components/brand';

export function ChatAvatar({ animated = false }: { animated?: boolean }) {
  return <span className="ai-avatar" aria-hidden="true"><MatrixMark animated={animated} /></span>;
}

export function ExamplePrompt({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className="example-prompt" {...props}>{children}</button>;
}

export function UserBubble({ children }: { children: ReactNode }) {
  return <div className="message-content user-bubble">{children}</div>;
}

export function ComposerTooltip({ label }: { label: string }) {
  return (
    <button type="button" className="composer-tooltip-trigger" aria-label="快捷键说明" aria-describedby="composer-keyboard-tooltip">
      <Keyboard size={15} aria-hidden="true" />
      <span id="composer-keyboard-tooltip" className="composer-tooltip" role="tooltip">{label}</span>
    </button>
  );
}
