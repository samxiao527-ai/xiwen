import type { Citation } from '@/lib/knowledge/types';

/** 模型输出的显式层级（经引用校验后保存到 structured.qa.presentation）。 */
export interface QaPresentationBlock {
  text: string;
  citations: Citation[];
}

export interface QaPresentationSection {
  heading: string;
  blocks: QaPresentationBlock[];
}

export interface QaPresentation {
  summary: QaPresentationBlock;
  keyPoints: QaPresentationBlock[];
  sections: QaPresentationSection[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeBlock(value: unknown): QaPresentationBlock | null {
  if (!isRecord(value) || typeof value.text !== 'string' || !value.text.trim()) return null;
  const citations = Array.isArray(value.citations)
    ? (value.citations.filter(isRecord) as unknown as Citation[])
    : [];
  return { text: value.text, citations };
}

/** 校验历史/实时 structured.qa.presentation；格式不合法时返回 undefined，前端退回 Markdown 渲染。 */
export function normalizeQaPresentation(value: unknown): QaPresentation | undefined {
  if (!isRecord(value)) return undefined;
  const summary = normalizeBlock(value.summary);
  if (!summary) return undefined;

  const keyPoints: QaPresentationBlock[] = [];
  if (value.keyPoints !== undefined) {
    if (!Array.isArray(value.keyPoints)) return undefined;
    for (const item of value.keyPoints) {
      const block = normalizeBlock(item);
      if (!block) return undefined;
      keyPoints.push(block);
    }
  }

  if (!Array.isArray(value.sections) || value.sections.length === 0) return undefined;
  const sections: QaPresentationSection[] = [];
  for (const rawSection of value.sections) {
    if (!isRecord(rawSection) || typeof rawSection.heading !== 'string' || !rawSection.heading.trim()) return undefined;
    if (!Array.isArray(rawSection.blocks) || rawSection.blocks.length === 0) return undefined;
    const blocks: QaPresentationBlock[] = [];
    for (const rawBlock of rawSection.blocks) {
      const block = normalizeBlock(rawBlock);
      if (!block) return undefined;
      blocks.push(block);
    }
    sections.push({ heading: rawSection.heading, blocks });
  }

  return { summary, keyPoints, sections };
}

/** 把结构化回答摊平成普通 Markdown：摘要当首段、要点用无序列表、分节用三级标题加段落。 */
export function qaPresentationMarkdown(presentation: QaPresentation): string {
  const parts: string[] = [];
  const summary = presentation.summary.text.trim();
  if (summary) parts.push(summary);
  const keyPoints = presentation.keyPoints
    .map((point) => point.text.trim().replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\s*\n+\s*/g, ' '))
    .filter(Boolean);
  if (keyPoints.length > 0) {
    parts.push(keyPoints.map((point) => `- ${point}`).join('\n'));
  }
  for (const section of presentation.sections) {
    const heading = section.heading.trim();
    const blocks = section.blocks.map((block) => block.text.trim()).filter(Boolean);
    if (!heading && blocks.length === 0) continue;
    if (heading) parts.push(`### ${heading}`);
    if (blocks.length > 0) parts.push(blocks.join('\n\n'));
  }
  return parts.join('\n\n');
}
