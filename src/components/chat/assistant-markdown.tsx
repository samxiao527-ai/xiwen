'use client';

import { Check, Copy } from 'lucide-react';
import {
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { Element, ElementContent, Root } from 'hast';

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement(node)) return extractText((node.props as { children?: ReactNode }).children);
  return '';
}

function CodeBlock({ code, language, children }: { code: string; language: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 剪贴板不可用时保持原状，不打断阅读。
    }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="md-code-lang">{language || '代码'}</span>
        <button type="button" className="md-code-copy" onClick={() => { void copy(); }} aria-label={copied ? '已复制代码' : '复制代码'}>
          {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="md-code-pre">{children}</pre>
    </div>
  );
}

function CodePre({ children }: ComponentProps<'pre'>) {
  const first = Array.isArray(children) ? children[0] : children;
  let language = '';
  if (isValidElement(first)) {
    const className = (first.props as { className?: unknown }).className;
    if (typeof className === 'string') {
      const match = /(?:^|\s)language-([\w#+.-]+)/.exec(className);
      if (match) language = match[1];
    }
  }
  const code = extractText(children).replace(/\n$/, '');
  return <CodeBlock code={code} language={language}>{children}</CodeBlock>;
}

/** 把流式光标插到最后一个有文字内容的节点末尾，让光标紧跟正在输出的字。 */
function rehypeStreamCursor() {
  return (tree: Root) => {
    const cursor: Element = {
      type: 'element',
      tagName: 'span',
      properties: { className: ['stream-cursor'], 'aria-hidden': 'true' },
      children: [],
    };
    const visit = (node: Root | Element): boolean => {
      const children = node.children as ElementContent[];
      if (!children?.length) return false;
      for (let index = children.length - 1; index >= 0; index -= 1) {
        const child = children[index];
        if (child.type === 'text') {
          if (child.value.trim().length > 0) {
            children.splice(index + 1, 0, cursor);
            return true;
          }
        } else if (child.type === 'element' && visit(child)) {
          return true;
        }
      }
      return false;
    };
    if (!visit(tree)) tree.children.push(cursor);
  };
}

const COMPONENTS: Components = {
  pre: CodePre,
  table: ({ children }) => (
    <div className="md-table-wrap" tabIndex={0} role="region" aria-label="表格（可横向滚动）">
      <table>{children}</table>
    </div>
  ),
  a: ({ children, node, ...props }) => {
    void node;
    return <a {...props} target="_blank" rel="noopener noreferrer">{children}</a>;
  },
};

/**
 * 答疑回复正文的 Markdown 渲染：GFM（标题/列表/表格/删除线/任务列表）+ KaTeX 公式。
 * 默认不解析原始 HTML，链接沿用 react-markdown 的安全 URL 过滤。
 */
export function AssistantMarkdown({ content, streaming = false }: { content: string; streaming?: boolean }) {
  return (
    <div className={`assistant-markdown${streaming ? ' is-revealing' : ''}`} aria-busy={streaming || undefined}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={streaming ? [rehypeKatex, rehypeStreamCursor] : [rehypeKatex]}
        components={COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
