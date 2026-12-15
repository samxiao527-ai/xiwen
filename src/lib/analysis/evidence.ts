import { verifyEssayEvidence, splitEssayParagraphs, type EssayEvidence } from '@/lib/grading/evidence';
import {
  aiEssayObservationSchema,
  type ObservationDimension,
  type ObservationTrend,
} from './schema';

export { splitEssayParagraphs };

export interface EvidenceValidation {
  evidence: EssayEvidence[];
  dropped: EssayEvidence[];
}

// 逐字且段落准确才通过；任何改写、错位或越界都剔除。
export function validateEssayEvidence(content: string, evidence: EssayEvidence[]): EvidenceValidation {
  const valid: EssayEvidence[] = [];
  const dropped: EssayEvidence[] = [];
  for (const item of evidence) {
    if (verifyEssayEvidence(content, item)) {
      valid.push(item);
    } else {
      dropped.push(item);
    }
  }
  return { evidence: valid, dropped };
}

export interface VerifiedObservationEntry {
  dimension: ObservationDimension;
  observation: string;
  trend: ObservationTrend | null;
  problemKey: string | null;
  explanation: string | null;
  action: string | null;
  evidence: EssayEvidence[];
}

// 稳定问题键的确定性归一化：NFKC、小写、折叠空白；空文本返回空串。
export function normalizeProblemKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

// 模型输出先过结构校验，再按学生正文核验证据；
// 一条观察至少要有一条逐字证据，否则整条剔除，不进入覆盖数量与最终结论。
export function selectVerifiedEntries(raw: unknown, studentContent: string): VerifiedObservationEntry[] {
  const parsed = aiEssayObservationSchema.parse(raw);
  const entries: VerifiedObservationEntry[] = [];
  for (const entry of parsed.entries) {
    const { evidence } = validateEssayEvidence(studentContent, entry.evidence);
    if (evidence.length === 0) continue;
    const normalizedKey = entry.problemKey ? normalizeProblemKey(entry.problemKey) : '';
    entries.push({
      dimension: entry.dimension,
      observation: entry.observation,
      trend: entry.trend ?? null,
      problemKey: normalizedKey || null,
      explanation: entry.explanation ?? null,
      action: entry.action ?? null,
      evidence,
    });
  }
  return entries;
}
