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
