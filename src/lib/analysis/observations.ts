import 'server-only';
import { generateAnalysisObservation } from '@/lib/ai';
import { buildObservationPrompt } from './prompt';
import { selectVerifiedEntries, type VerifiedObservationEntry } from './evidence';
import type { AnalysisSnapshotItem } from './schema';

export interface ObservationDependencies {
  generate?: (prompt: string) => Promise<unknown>;
}

// 对单个快照稿件执行一次有界观察：构造提示、调用模型、按学生正文核验证据。
export async function observeEssayRevision(
  item: AnalysisSnapshotItem,
  dependencies: ObservationDependencies = {},
): Promise<{ entries: VerifiedObservationEntry[] }> {
  const generate = dependencies.generate ?? generateAnalysisObservation;
  const raw = await generate(buildObservationPrompt(item));
  return { entries: selectVerifiedEntries(raw, item.studentContent) };
}
