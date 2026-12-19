export interface EssayEvidence {
  paragraph: number;
  excerpt: string;
}

export function splitEssayParagraphs(content: string): string[] {
  return content
    .split(/\r?\n/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

function normalizeEvidenceText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

export function verifyEssayEvidence(content: string, evidence: EssayEvidence): boolean {
  const paragraphs = splitEssayParagraphs(content);
  if (!Number.isInteger(evidence.paragraph) || evidence.paragraph < 1 || evidence.paragraph > paragraphs.length) {
    return false;
  }
  const excerpt = normalizeEvidenceText(evidence.excerpt);
  if (!excerpt) return false;
  return normalizeEvidenceText(paragraphs[evidence.paragraph - 1]).includes(excerpt);
}

// 引用逐字命中了其他段落时返回正确的 1 起始段号，用于自动纠偏；
// 全文都未逐字命中（模型改写／编造引用）返回 null，仍按校验失败处理。
export function locateEssayEvidence(content: string, excerpt: string): number | null {
  const normalized = normalizeEvidenceText(excerpt);
  if (!normalized) return null;
  const paragraphs = splitEssayParagraphs(content);
  const index = paragraphs.findIndex((paragraph) => normalizeEvidenceText(paragraph).includes(normalized));
  return index === -1 ? null : index + 1;
}
