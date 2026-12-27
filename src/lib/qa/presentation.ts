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

/** 超过约 400 字且不止一节时，默认只展开第一节，其余分节折叠可展开。 */
export const QA_COLLAPSE_CHAR_THRESHOLD = 400;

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

/** 展示顺序：结论 → 要点 → 各分节内容块。 */
export function qaPresentationTexts(presentation: QaPresentation): string[] {
  return [
    presentation.summary.text,
    ...presentation.keyPoints.map((point) => point.text),
    ...presentation.sections.flatMap((section) => section.blocks.map((block) => block.text)),
  ];
}

export function qaPresentationCharCount(presentation: QaPresentation): number {
  return qaPresentationTexts(presentation).reduce((total, text) => total + Array.from(text).length, 0);
}

export function shouldCollapseQaPresentation(presentation: QaPresentation): boolean {
  return presentation.sections.length > 1 && qaPresentationCharCount(presentation) > QA_COLLAPSE_CHAR_THRESHOLD;
}
