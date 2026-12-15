import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAnalyticMemory } from '@/lib/memory/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { toUserErrorMessage } from '@/lib/ui-errors';
import type { Task } from '@/lib/tasks/schema';
import {
  OBSERVATION_DIMENSIONS,
  parseAnalysisScopeRequest,
  type AnalysisIssue,
  type AnalysisReadingListItem,
  type AnalysisResult,
  type AnalysisScope,
  type AnalysisSnapshotItem,
  type AnalysisTrendItem,
  type EssayObservationRecord,
  type ObservationDimension,
} from './schema';
import { defaultTimeZone, resolveAnalysisScope } from './scope';
import { observeEssayRevision, type ObservationDependencies } from './observations';
import { normalizeProblemKey, type VerifiedObservationEntry } from './evidence';

export { observeEssayRevision };
export type { ObservationDependencies };

export interface AnalysisFailure {
  essayId: string;
  revisionId: string;
  title: string;
  reason: string;
}

export interface AnalysisUnitDependencies {
  admin?: SupabaseClient;
  observe?: (item: AnalysisSnapshotItem) => Promise<{ entries: VerifiedObservationEntry[] }>;
  createMemory?: (userId: string, input: unknown) => Promise<unknown>;
  now?: () => Date;
}

const DIMENSION_LABELS: Record<ObservationDimension, string> = {
  argumentation: '论证',
  structure: '结构',
  textual_evidence: '文本证据',
  analysis: '分析',
  language: '语言',
};

interface RevisionRow {
  id: string;
  revision_number: number;
  input: unknown;
  origin: 'submitted' | 'saved_draft';
  created_at: string;
}

function extractStudentContent(input: unknown, assessmentType: 'paper1' | 'paper2'): {
  studentContent: string;
  question: string | null;
  works: [string, string] | null;
  sourceText: string | null;
  guidingQuestion: string | null;
} {
  const value = (input ?? {}) as {
    content?: unknown;
    question?: unknown;
    works?: unknown;
    responses?: Array<{ sourceText?: unknown; guidingQuestion?: unknown; content?: unknown }>;
  };
  if (assessmentType === 'paper2') {
    const works = Array.isArray(value.works) ? value.works.filter((work): work is string => typeof work === 'string') : [];
    return {
      studentContent: typeof value.content === 'string' ? value.content : '',
      question: typeof value.question === 'string' ? value.question : null,
      works: works.length === 2 ? [works[0], works[1]] : null,
      sourceText: null,
      guidingQuestion: null,
    };
  }
  const responses = Array.isArray(value.responses) ? value.responses : [];
  const contents = responses.map((response) => (typeof response.content === 'string' ? response.content : ''));
  const first = responses[0] ?? {};
  return {
    studentContent: contents.join('\n\n'),
    question: null,
    works: null,
    sourceText: typeof first.sourceText === 'string' ? first.sourceText : null,
    guidingQuestion: typeof first.guidingQuestion === 'string' ? first.guidingQuestion : null,
  };
}

// 列出范围内的作文与稿件：默认每篇取窗口内最新一稿；明确各版比较时取全部匹配稿件。
// 主动保存的草稿仅在显式要求时纳入。结果按保存时间倒序、标题升序排序。
export async function listScopeEssays(admin: SupabaseClient, userId: string, scope: AnalysisScope): Promise<AnalysisSnapshotItem[]> {
  const { data: essays, error } = await admin.from('essays')
    .select('id, title, level, assessment_type')
    .eq('user_id', userId);
  if (error) throw error;

  const perEssay: Array<{ essay: { id: string; title: string; level: AnalysisSnapshotItem['level']; assessment_type: 'paper1' | 'paper2' }; revisions: RevisionRow[] }> = [];
  for (const essay of (essays ?? []) as Array<{ id: string; title: string; level: AnalysisSnapshotItem['level']; assessment_type: 'paper1' | 'paper2' }>) {
    if (scope.paperType && essay.assessment_type !== scope.paperType) continue;
    const { data: revisions, error: revisionError } = await admin.from('essay_revisions')
      .select('id, revision_number, input, origin, created_at')
      .eq('essay_id', essay.id)
      .gte('created_at', scope.from)
      .lte('created_at', scope.to)
      .order('revision_number', { ascending: false });
    if (revisionError) throw revisionError;
    const matched = ((revisions ?? []) as RevisionRow[]).filter((revision) => revision.origin === 'submitted' || scope.includeSavedDrafts);
    if (scope.works && scope.works.length > 0) {
      const referenced = matched.some((revision) => {
        const { works } = extractStudentContent(revision.input, 'paper2');
        return works ? scope.works!.some((work) => works.includes(work)) : false;
      });
      if (!referenced) continue;
    }
    if (matched.length === 0) continue;
    perEssay.push({ essay, revisions: matched });
  }

  perEssay.sort((left, right) => {
    const leftLatest = left.revisions[0].created_at;
    const rightLatest = right.revisions[0].created_at;
    if (leftLatest !== rightLatest) return leftLatest < rightLatest ? 1 : -1;
    return left.essay.title.localeCompare(right.essay.title, 'zh-Hans-CN');
  });
  const limited = scope.limit === null ? perEssay : perEssay.slice(0, scope.limit);

  const items: AnalysisSnapshotItem[] = [];
  for (const { essay, revisions } of limited) {
    const picked = scope.revisions === 'all' ? revisions : revisions.slice(0, 1);
    for (const revision of picked) {
      const extracted = extractStudentContent(revision.input, essay.assessment_type);
      if (!extracted.studentContent.trim()) continue;
      items.push({
        essayId: essay.id,
        revisionId: revision.id,
        revisionNumber: revision.revision_number,
        title: essay.title,
        assessmentType: essay.assessment_type,
        level: essay.level,
        origin: revision.origin,
        savedAt: revision.created_at,
        ...extracted,
      });
    }
  }
  items.sort((left, right) => {
    if (left.savedAt !== right.savedAt) return left.savedAt < right.savedAt ? 1 : -1;
    const byTitle = left.title.localeCompare(right.title, 'zh-Hans-CN');
    if (byTitle !== 0) return byTitle;
    return right.revisionNumber - left.revisionNumber;
  });
  return items;
}

export async function planAnalysisUnits(admin: SupabaseClient, userId: string, rawInput: unknown): Promise<{ totalUnits: number }> {
  const request = parseAnalysisScopeRequest(rawInput);
  // 服务端契约：计划直接按确认时固定的稿件集合，不重新列库，避免确认后新稿改变任务规模。
  if (request.expectedRevisionIds && request.expectedRevisionIds.length > 0) {
    return { totalUnits: request.expectedRevisionIds.length + 2 };
  }
  const scope = resolveAnalysisScope(rawInput, new Date(), defaultTimeZone());
  const items = await listScopeEssays(admin, userId, scope);
  return { totalUnits: items.length + 2 };
}

export async function createAnalysisSnapshot(
  admin: SupabaseClient,
  userId: string,
  taskId: string,
  items: AnalysisSnapshotItem[],
): Promise<void> {
  if (items.length === 0) return;
  // 单元在 saveProgress 前崩溃重跑时不得产生重复快照行。
  const { error } = await admin.from('analysis_task_revisions').upsert(
    items.map((item) => ({
      task_id: taskId,
      user_id: userId,
      essay_id: item.essayId,
      revision_id: item.revisionId,
      snapshot: item,
    })),
    { onConflict: 'task_id,revision_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

export async function loadSnapshotItems(admin: SupabaseClient, taskId: string, userId: string): Promise<AnalysisSnapshotItem[]> {
  const { data, error } = await admin.from('analysis_task_revisions')
    .select('snapshot')
    .eq('task_id', taskId)
    .eq('user_id', userId);
  if (error) throw error;
  const items = ((data ?? []) as Array<{ snapshot: AnalysisSnapshotItem }>).map((row) => row.snapshot);
  items.sort((left, right) => {
    if (left.savedAt !== right.savedAt) return left.savedAt < right.savedAt ? 1 : -1;
    const byTitle = left.title.localeCompare(right.title, 'zh-Hans-CN');
    if (byTitle !== 0) return byTitle;
    return right.revisionNumber - left.revisionNumber;
  });
  // 去重并保持确定排序：同一 revision 只保留排序后的第一条。
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.revisionId)) return false;
    seen.add(item.revisionId);
    return true;
  });
}

export async function persistObservations(
  admin: SupabaseClient,
  userId: string,
  taskId: string,
  item: AnalysisSnapshotItem,
  entries: VerifiedObservationEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  // 单元在 saveProgress 前崩溃重跑时不得产生重复观察行。
  const { error } = await admin.from('essay_observations').upsert(
    entries.map((entry) => ({
      task_id: taskId,
      user_id: userId,
      essay_id: item.essayId,
      revision_id: item.revisionId,
      dimension: entry.dimension,
      observation: entry.observation,
      evidence: entry.evidence,
      trend: entry.trend,
      problem_key: entry.problemKey,
      explanation: entry.explanation,
      action: entry.action,
      verified: true,
    })),
    { onConflict: 'task_id,revision_id,dimension', ignoreDuplicates: true },
  );
  if (error) throw error;
}

export async function loadObservationRecords(admin: SupabaseClient, taskId: string, userId: string): Promise<EssayObservationRecord[]> {
  const { data, error } = await admin.from('essay_observations')
    .select('essay_id, revision_id, dimension, observation, evidence, trend, problem_key, explanation, action, created_at')
    .eq('task_id', taskId)
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  const records = ((data ?? []) as Array<{
    essay_id: string;
    revision_id: string;
    dimension: ObservationDimension;
    observation: string;
    evidence: EssayObservationRecord['evidence'];
    trend: EssayObservationRecord['trend'];
    problem_key: string | null;
    explanation: string | null;
    action: string | null;
  }>).map((row) => ({
    essayId: row.essay_id,
    revisionId: row.revision_id,
    dimension: row.dimension,
    observation: row.observation,
    evidence: row.evidence,
    trend: row.trend,
    problemKey: row.problem_key,
    explanation: row.explanation,
    action: row.action,
    verified: true,
  }));
  records.sort((left, right) => {
    if (left.essayId !== right.essayId) return left.essayId < right.essayId ? -1 : 1;
    if (left.revisionId !== right.revisionId) return left.revisionId < right.revisionId ? -1 : 1;
    return left.dimension < right.dimension ? -1 : left.dimension > right.dimension ? 1 : 0;
  });
  // 去重并保持确定排序：同一 revision 的同一维度只保留第一条。
  const seen = new Set<string>();
  return records.filter((record) => {
    const key = `${record.revisionId}:${record.dimension}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function issueEvidenceFor(records: EssayObservationRecord[], items: AnalysisSnapshotItem[]): AnalysisIssue['evidence'] {
  const titles = new Map(items.map((item) => [item.essayId, item.title]));
  const picked: AnalysisIssue['evidence'] = [];
  const covered = new Set<string>();
  for (const record of records) {
    if (picked.length >= 4) break;
    // 优先覆盖不同作文；已覆盖不少于两篇后才允许跳过重复作文。
    if (covered.has(record.essayId) && covered.size >= 2) continue;
    const evidence = record.evidence[0];
    if (!evidence) continue;
    covered.add(record.essayId);
    picked.push({
      essayId: record.essayId,
      revisionId: record.revisionId,
      title: titles.get(record.essayId) ?? record.essayId,
      paragraph: evidence.paragraph,
      excerpt: evidence.excerpt,
    });
  }
  return picked;
}

// 纯函数：覆盖数、共同问题、例外、趋势与完整性全部由通过校验的逐篇记录计算，
// 模型散文不进入任何数量结论。
export function buildAnalysisResult(args: {
  items: AnalysisSnapshotItem[];
  records: EssayObservationRecord[];
  failures: AnalysisFailure[];
  asOf: string;
  fromDate: string;
  toDate: string;
}): AnalysisResult {
  const { items, records, failures, asOf, fromDate, toDate } = args;
  const titles = new Map(items.map((item) => [item.essayId, item.title]));
  const readingList: AnalysisReadingListItem[] = items.map((item) => ({
    essayId: item.essayId,
    revisionId: item.revisionId,
    revisionNumber: item.revisionNumber,
    title: item.title,
    assessmentType: item.assessmentType,
    level: item.level,
    origin: item.origin,
    savedAt: item.savedAt,
  }));

  const coverage = OBSERVATION_DIMENSIONS.map((dimension) => ({
    dimension,
    essayCount: new Set(records.filter((record) => record.dimension === dimension).map((record) => record.essayId)).size,
    totalEssays: items.length,
  }));

  const commonIssues: AnalysisIssue[] = [];
  if (items.length >= 2) {
    // 按（维度，稳定问题键）归组：同一维度但不同问题绝不合并；
    // 无问题键的记录按归一化观察文本分组，只有模型确认为是同一问题的记录才会合并。
    const groups = new Map<string, EssayObservationRecord[]>();
    for (const record of records) {
      const key = `${record.dimension}\u0000${record.problemKey ? normalizeProblemKey(record.problemKey) : `obs:${normalizeProblemKey(record.observation)}`}`;
      const list = groups.get(key) ?? [];
      list.push(record);
      groups.set(key, list);
    }
    const sortedGroupKeys = [...groups.keys()].sort();
    for (const key of sortedGroupKeys) {
      const groupRecords = [...(groups.get(key) ?? [])].sort((left, right) => {
        if (left.essayId !== right.essayId) return left.essayId < right.essayId ? -1 : 1;
        return left.revisionId < right.revisionId ? -1 : left.revisionId > right.revisionId ? 1 : 0;
      });
      const coveredEssayIds = [...new Set(groupRecords.map((record) => record.essayId))].sort();
      if (coveredEssayIds.length < 2) continue;
      const firstWith = <T,>(pick: (record: EssayObservationRecord) => T | null): T | null => {
        for (const record of groupRecords) {
          const value = pick(record);
          if (value !== null && value !== undefined && value !== '') return value;
        }
        return null;
      };
      commonIssues.push({
        dimension: groupRecords[0].dimension,
        problemKey: firstWith((record) => (record.problemKey ? normalizeProblemKey(record.problemKey) : null)),
        observation: groupRecords[0].observation,
        explanation: firstWith((record) => record.explanation),
        nextAction: firstWith((record) => record.action),
        coveredEssayIds,
        coverage: { count: coveredEssayIds.length, total: items.length },
        evidence: issueEvidenceFor(groupRecords, items),
        exceptions: items.filter((item) => !coveredEssayIds.includes(item.essayId)).map((item) => ({ essayId: item.essayId, title: item.title })),
      });
    }
  }

  const trends: AnalysisTrendItem[] = records
    .filter((record) => record.trend !== null)
    .map((record) => ({
      dimension: record.dimension,
      essayId: record.essayId,
      revisionId: record.revisionId,
      title: titles.get(record.essayId) ?? record.essayId,
      observation: record.observation,
      trend: record.trend!,
      evidence: record.evidence,
    }));

  const analyzedKeys = new Set(records.map((record) => `${record.essayId}:${record.revisionId}`));
  const missing = items.filter((item) => !analyzedKeys.has(`${item.essayId}:${item.revisionId}`));
  const incomplete: string[] = [];
  const seen = new Set<string>();
  for (const item of missing) {
    if (seen.has(item.essayId)) continue;
    seen.add(item.essayId);
    incomplete.push(item.title);
  }
  for (const failure of failures) {
    if (seen.has(failure.essayId)) continue;
    seen.add(failure.essayId);
    incomplete.push(failure.title);
  }

  return {
    kind: 'cross_essay_analysis',
    asOf,
    fromDate,
    toDate,
    readingList,
    coverage,
    commonIssues,
    improved: trends.filter((trend) => trend.trend === 'improved'),
    persistent: trends.filter((trend) => trend.trend === 'persistent'),
    emerging: trends.filter((trend) => trend.trend === 'new'),
    incomplete,
    complete: items.length > 0 && failures.length === 0 && missing.length === 0,
  };
}

function summarizeAnalysis(analysis: AnalysisResult): string {
  const lines = [
    `逐篇阅读 ${analysis.fromDate} 至 ${analysis.toDate} 保存的 ${analysis.readingList.length} 篇作文（截至 ${analysis.asOf}）。`,
  ];
  for (const issue of analysis.commonIssues) {
    lines.push(`${DIMENSION_LABELS[issue.dimension]}：${issue.observation}（${issue.coverage.count}/${issue.coverage.total} 篇）`);
  }
  for (const item of analysis.improved) {
    lines.push(`已改善·${DIMENSION_LABELS[item.dimension]}（${item.title}）`);
  }
  for (const item of analysis.persistent) {
    lines.push(`持续问题·${DIMENSION_LABELS[item.dimension]}（${item.title}）`);
  }
  return lines.join('\n').slice(0, 2_000);
}

function buildMemoryInput(analysis: AnalysisResult, scopeInfo: { from: string; to: string }, taskId: string) {
  return {
    category: 'learning_track',
    content: summarizeAnalysis(analysis),
    validFrom: scopeInfo.from,
    validTo: scopeInfo.to,
    sources: analysis.readingList.map((item) => ({ essayId: item.essayId, revisionId: item.revisionId })),
    // 任务来源幂等键：综合单元在记忆写入后、saveProgress 前崩溃重跑不会重复沉淀。
    sourceTaskId: taskId,
  };
}

function asFailureList(value: unknown): AnalysisFailure[] {
  return Array.isArray(value) ? (value as AnalysisFailure[]) : [];
}

// 任务单元：0 固定快照；1..K 逐篇观察（K = totalUnits - 2）；最后一单元综合结果。
// 只有全部快照项成功才标记完整并沉淀分析记忆。
export async function runAnalysisUnit(
  task: Task,
  unitIndex: number,
  dependencies: AnalysisUnitDependencies = {},
): Promise<{ stage: string; result: Record<string, unknown> }> {
  const admin = dependencies.admin ?? createSupabaseAdminClient();
  const now = dependencies.now ?? (() => new Date());
  const result = (task.result ?? {}) as Record<string, unknown>;
  const planned = Math.max((task.totalUnits ?? 0) - 2, 0);

  if (unitIndex === 0) {
    if (typeof result.essayCount === 'number' && typeof result.asOf === 'string') {
      return { stage: 'snapshot_ready', result: {} };
    }
    const request = parseAnalysisScopeRequest(task.input);
    // 锚定：无契约时按任务创建时刻（创建后保存的新稿不进入窗口）；
    // 有契约时按范围确认时刻，且快照固定为确认时圈定的稿件集合，绝不换成其他稿。
    const anchor = request.asOf ? new Date(request.asOf) : new Date(task.createdAt);
    const scope = resolveAnalysisScope(task.input, anchor, defaultTimeZone());
    const listed = await listScopeEssays(admin, task.userId, scope);
    let items: AnalysisSnapshotItem[];
    const failures: AnalysisFailure[] = [];
    if (request.expectedRevisionIds && request.expectedRevisionIds.length > 0) {
      const expected = new Set(request.expectedRevisionIds);
      items = listed.filter((item) => expected.has(item.revisionId));
      const foundIds = new Set(items.map((item) => item.revisionId));
      for (const revisionId of request.expectedRevisionIds) {
        if (foundIds.has(revisionId)) continue;
        // 缺失项显式记为失败：最终结果被标记为不完整，不得静默替换或省略。
        failures.push({
          essayId: '',
          revisionId,
          title: '确认清单中的稿件',
          reason: '稿件在范围确认后被删除或不可用',
        });
      }
    } else {
      // 单元数以创建时范围为准；快照固定最近 K 篇，任务期间的新稿不混入。
      items = listed.slice(0, planned);
    }
    await createAnalysisSnapshot(admin, task.userId, task.id, items);
    return {
      stage: 'snapshot_ready',
      result: {
        essayCount: items.length,
        asOf: anchor.toISOString(),
        scope: { from: scope.from, to: scope.to, fromDate: scope.fromDate, toDate: scope.toDate },
        ...(failures.length > 0 ? { failures } : {}),
      },
    };
  }

  if (unitIndex <= planned) {
    const items = await loadSnapshotItems(admin, task.id, task.userId);
    const item = items[unitIndex - 1];
    const stage = `observed_${unitIndex}_of_${planned}`;
    if (!item) return { stage, result: {} };
    const observed = Array.isArray(result.observed) ? [...(result.observed as string[])] : [];
    const failures = asFailureList(result.failures);
    const key = `${item.essayId}:${item.revisionId}`;
    if (observed.includes(key) || failures.some((failure) => failure.revisionId === item.revisionId)) {
      return { stage, result: {} };
    }
    try {
      const observe = dependencies.observe ?? ((snapshotItem: AnalysisSnapshotItem) => observeEssayRevision(snapshotItem));
      const { entries } = await observe(item);
      await persistObservations(admin, task.userId, task.id, item, entries);
      observed.push(key);
      return { stage, result: { observed } };
    } catch (error) {
      failures.push({
        essayId: item.essayId,
        revisionId: item.revisionId,
        title: item.title,
        reason: toUserErrorMessage(error, 'task'),
      });
      return { stage, result: { failures } };
    }
  }

  const items = await loadSnapshotItems(admin, task.id, task.userId);
  const records = await loadObservationRecords(admin, task.id, task.userId);
  const failures = asFailureList(result.failures);
  const scopeInfo = (result.scope ?? {}) as { from?: string; to?: string; fromDate?: string; toDate?: string };
  const analysis = buildAnalysisResult({
    items,
    records,
    failures,
    asOf: typeof result.asOf === 'string' ? result.asOf : now().toISOString(),
    fromDate: scopeInfo.fromDate ?? '',
    toDate: scopeInfo.toDate ?? '',
  });

  let memoryWarning: string | null = null;
  if (analysis.complete && scopeInfo.from && scopeInfo.to) {
    try {
      const createMemory = dependencies.createMemory ?? ((userId: string, input: unknown) => createAnalyticMemory(userId, input));
      await createMemory(task.userId, buildMemoryInput(analysis, { from: scopeInfo.from, to: scopeInfo.to }, task.id));
    } catch {
      memoryWarning = '学习记忆暂不可用，本次未保存跨作文分析结论';
    }
  }
  return { stage: 'complete', result: { analysis, memoryWarning } };
}
