import { describe, expect, it } from 'vitest';
import { buildAnalysisResult, observeEssayRevision, planAnalysisUnits, runAnalysisUnit } from '@/lib/analysis/service';
import type { AnalysisSnapshotItem, EssayObservationRecord } from '@/lib/analysis/schema';
import type { Task } from '@/lib/tasks/schema';

function makeItem(essayId: string, revisionId: string, overrides: Partial<AnalysisSnapshotItem> = {}): AnalysisSnapshotItem {
  return {
    essayId,
    revisionId,
    revisionNumber: 1,
    title: `作文-${essayId}`,
    assessmentType: 'paper2',
    level: 'SL',
    origin: 'submitted',
    savedAt: '2026-11-10T08:00:00.000Z',
    studentContent: `第一段关于${essayId}的论述内容。\n\n第二段关于${essayId}的展开。`,
    question: '比较两位作者如何表现孤独。',
    works: ['作品甲', '作品乙'],
    sourceText: null,
    guidingQuestion: null,
    ...overrides,
  };
}

function makeRecord(
  essayId: string,
  revisionId: string,
  dimension: EssayObservationRecord['dimension'],
  overrides: Partial<EssayObservationRecord> = {},
): EssayObservationRecord {
  return {
    essayId,
    revisionId,
    dimension,
    observation: `${essayId} ${dimension} 观察`,
    evidence: [{ paragraph: 1, excerpt: `第一段关于${essayId}的论述内容` }],
    trend: null,
    problemKey: null,
    explanation: null,
    action: null,
    verified: true,
    ...overrides,
  };
}

const ARGS = { failures: [] as never[], asOf: '2026-11-17T06:30:00.000Z', fromDate: '2026-10-19', toDate: '2026-11-17' };

describe('综合结果确定性计算', () => {
  it('覆盖数只按通过校验的逐篇记录去重计算', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const records = [
      makeRecord('e1', 'r1', 'argumentation'),
      makeRecord('e1', 'r1', 'argumentation', { observation: '同维度第二条' }),
      makeRecord('e2', 'r2', 'argumentation'),
      makeRecord('e2', 'r2', 'language'),
    ];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    const argumentation = result.coverage.find((entry) => entry.dimension === 'argumentation');
    expect(argumentation).toMatchObject({ essayCount: 2, totalEssays: 2 });
    const language = result.coverage.find((entry) => entry.dimension === 'language');
    expect(language).toMatchObject({ essayCount: 1, totalEssays: 2 });
    expect(result.complete).toBe(true);
  });

  it('共同问题至少引用两篇不同作文的证据并列出例外', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2'), makeItem('e3', 'r3')];
    const records = [
      makeRecord('e1', 'r1', 'argumentation', { problemKey: '观点缺少收束' }),
      makeRecord('e2', 'r2', 'argumentation', { problemKey: '观点缺少收束' }),
      makeRecord('e3', 'r3', 'language'),
    ];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.commonIssues).toHaveLength(1);
    const issue = result.commonIssues[0];
    expect(issue.dimension).toBe('argumentation');
    expect(issue.coverage).toEqual({ count: 2, total: 3 });
    expect(issue.coveredEssayIds.sort()).toEqual(['e1', 'e2']);
    expect(new Set(issue.evidence.map((item) => item.essayId)).size).toBeGreaterThanOrEqual(2);
    for (const evidence of issue.evidence) {
      expect(evidence.title).toBe(`作文-${evidence.essayId}`);
    }
    expect(issue.exceptions).toEqual([{ essayId: 'e3', title: '作文-e3' }]);
    expect(result.commonIssues.find((entry) => entry.dimension === 'language')).toBeUndefined();
  });

  it('例外与进步：trend 记录归入已改善、持续与新问题', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e1', 'r2', { revisionNumber: 2 })];
    const records = [
      makeRecord('e1', 'r2', 'structure', { trend: 'improved' }),
      makeRecord('e1', 'r2', 'analysis', { trend: 'persistent' }),
      makeRecord('e1', 'r2', 'language', { trend: 'new' }),
    ];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.improved.map((entry) => entry.dimension)).toEqual(['structure']);
    expect(result.persistent.map((entry) => entry.dimension)).toEqual(['analysis']);
    expect(result.emerging.map((entry) => entry.dimension)).toEqual(['language']);
  });

  it('部分失败明确列出并标记不完整', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const records = [makeRecord('e1', 'r1', 'argumentation')];
    const failures = [{ essayId: 'e2', revisionId: 'r2', title: '作文-e2', reason: '模型调用失败' }];
    const result = buildAnalysisResult({ ...ARGS, items, records, failures });
    expect(result.complete).toBe(false);
    expect(result.incomplete).toEqual(['作文-e2']);
  });

  it('没有产出任何校验记录的作文按未分析处理', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const records = [makeRecord('e1', 'r1', 'argumentation')];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.complete).toBe(false);
    expect(result.incomplete).toEqual(['作文-e2']);
  });

  it('结果包含阅读清单、覆盖数、例外、不完整项与截至时间', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const records = [makeRecord('e1', 'r1', 'argumentation'), makeRecord('e2', 'r2', 'argumentation')];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.asOf).toBe(ARGS.asOf);
    expect(result.fromDate).toBe('2026-10-19');
    expect(result.toDate).toBe('2026-11-17');
    expect(result.readingList.map((entry) => entry.essayId).sort()).toEqual(['e1', 'e2']);
    expect(result.readingList[0]).toMatchObject({ revisionNumber: 1, origin: 'submitted', assessmentType: 'paper2', level: 'SL' });
    expect(result.coverage).toHaveLength(5);
    expect(result.complete).toBe(true);
  });

  it('同一维度但不同问题键绝不合并为共同问题', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const records = [
      makeRecord('e1', 'r1', 'argumentation', { problemKey: '结尾缺少收束' }),
      makeRecord('e2', 'r2', 'argumentation', { problemKey: '论点跳跃' }),
    ];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.commonIssues).toEqual([]);
  });

  it('问题键归一化后相同才合并，并带解释与下一步修改', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2'), makeItem('e3', 'r3')];
    const records = [
      makeRecord('e1', 'r1', 'argumentation', {
        problemKey: '  结尾缺少收束 ', explanation: '对共同写作习惯的解释。', action: '下一次先写一句收束再展开。',
      }),
      makeRecord('e2', 'r2', 'argumentation', { problemKey: '结尾缺少收束' }),
      makeRecord('e3', 'r3', 'argumentation', { problemKey: '结尾缺少收束' }),
    ];
    const result = buildAnalysisResult({ items, records, ...ARGS });
    expect(result.commonIssues).toHaveLength(1);
    const issue = result.commonIssues[0];
    expect(issue.dimension).toBe('argumentation');
    expect(issue.problemKey).toBe('结尾缺少收束');
    expect(issue.explanation).toBe('对共同写作习惯的解释。');
    expect(issue.nextAction).toBe('下一次先写一句收束再展开。');
    expect(issue.coverage).toEqual({ count: 3, total: 3 });
    expect(new Set(issue.evidence.map((item) => item.essayId)).size).toBeGreaterThanOrEqual(2);
  });

  it('无问题键时按观察文本归一化分组：相同文本才合并', () => {
    const items = [makeItem('e1', 'r1'), makeItem('e2', 'r2')];
    const shared = '两篇共有的问题描述';
    const merged = buildAnalysisResult({
      items,
      records: [
        makeRecord('e1', 'r1', 'argumentation', { observation: shared }),
        makeRecord('e2', 'r2', 'argumentation', { observation: shared }),
      ],
      ...ARGS,
    });
    expect(merged.commonIssues).toHaveLength(1);
    expect(merged.commonIssues[0].problemKey).toBeNull();
    const different = buildAnalysisResult({
      items,
      records: [
        makeRecord('e1', 'r1', 'argumentation', { observation: shared }),
        makeRecord('e2', 'r2', 'argumentation', { observation: '另一篇完全不同的症状' }),
      ],
      ...ARGS,
    });
    expect(different.commonIssues).toEqual([]);
  });
});

describe('逐篇观察执行', () => {
  const paper1Item = makeItem('p1', 'rp1', {
    assessmentType: 'paper1',
    question: null,
    works: null,
    sourceText: '广告原文：画面以冷色调呈现深夜便利店。',
    guidingQuestion: '视觉元素如何建构意义？',
    studentContent: '第一段学生分析，紧扣视觉元素的含义。\n\n第二段学生分析，讨论色彩与孤独的关系。',
  });

  it('Paper 1 仅把学生正文当作可引用文本，被分析原文只作材料', async () => {
    let capturedPrompt = '';
    const { entries } = await observeEssayRevision(paper1Item, {
      generate: async (prompt) => {
        capturedPrompt = prompt;
        return {
          entries: [
            {
              dimension: 'textual_evidence',
              observation: '学生能引用正文细节。',
              evidence: [{ paragraph: 1, excerpt: '紧扣视觉元素的含义' }],
            },
            {
              dimension: 'analysis',
              observation: '误把被分析原文当学生写作。',
              evidence: [{ paragraph: 1, excerpt: '冷色调呈现深夜便利店' }],
            },
          ],
        };
      },
    });
    expect(capturedPrompt).toContain('被分析原文');
    expect(capturedPrompt).toContain('非学生写作');
    expect(capturedPrompt).toContain('【段落 1】第一段学生分析');
    expect(entries).toHaveLength(1);
    expect(entries[0].dimension).toBe('textual_evidence');
  });

  it('Paper 2 同时参考题目与两部作品信息', async () => {
    let capturedPrompt = '';
    await observeEssayRevision(makeItem('e1', 'r1'), {
      generate: async (prompt) => {
        capturedPrompt = prompt;
        return { entries: [{ dimension: 'argumentation', observation: '观点明确。', evidence: [{ paragraph: 1, excerpt: '第一段关于e1的论述内容' }] }] };
      },
    });
    expect(capturedPrompt).toContain('比较两位作者如何表现孤独。');
    expect(capturedPrompt).toContain('作品甲、作品乙');
  });

  it('模型调用失败向上抛出，由任务层记为部分失败', async () => {
    await expect(observeEssayRevision(makeItem('e1', 'r1'), {
      generate: async () => { throw new Error('模型不可用'); },
    })).rejects.toThrow('模型不可用');
  });
});

interface SnapshotRow {
  essay_id: string;
  revision_id: string;
  snapshot: AnalysisSnapshotItem;
}

// 最小内存 admin：只支持本测试用到的 essays / essay_revisions / analysis_task_revisions 查询。
function makeAdmin(
  essays: Array<{ id: string; title: string; level: string; assessment_type: string }>,
  revisions: Array<{ id: string; essay_id: string; input: unknown; origin: string; created_at: string }>,
  options: { missingRevisionIds?: string[] } = {},
) {
  const snapshotRows: SnapshotRow[] = [];
  const listCalls: string[][] = [];
  const visibleRevisions = revisions.filter((revision) => !(options.missingRevisionIds ?? []).includes(revision.id));
  const admin = {
    snapshotRows,
    listCalls,
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const query: Record<string, unknown> = {};
      query.select = () => query;
      query.eq = (column: string, value: unknown) => {
        filters[column] = value;
        return query;
      };
      query.gte = (column: string, value: unknown) => {
        filters[`${column}>=`] = value;
        return query;
      };
      query.lte = (column: string, value: unknown) => {
        filters[`${column}<=`] = value;
        return query;
      };
      query.order = () => query;
      query.upsert = (rows: SnapshotRow[]) => {
        snapshotRows.push(...rows);
        return { error: null };
      };
      query.then = (resolve: (value: { data: unknown; error: null }) => void) => {
        Promise.resolve().then(() => {
          if (table === 'essays') return resolve({ data: essays, error: null });
          if (table === 'essay_revisions') {
            listCalls.push(['list', table]);
            const data = visibleRevisions.filter((revision) => {
              if (filters.essay_id && revision.essay_id !== filters.essay_id) return false;
              if (filters['created_at>='] && revision.created_at < String(filters['created_at>='])) return false;
              if (filters['created_at<='] && revision.created_at > String(filters['created_at<='])) return false;
              return true;
            });
            return resolve({ data, error: null });
          }
          return resolve({ data: [], error: null });
        });
      };
      return query;
    },
  };
  return admin as unknown as Parameters<typeof planAnalysisUnits>[0] & {
    snapshotRows: SnapshotRow[];
    listCalls: string[][];
  };
}

const paper2Revision = (id: string, essayId: string, createdAt: string) => ({
  id,
  essay_id: essayId,
  revision_number: 1,
  input: {
    course: 'language_literature', level: 'SL', assessmentType: 'paper2',
    question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'],
    content: '作者甲以寒冷意象表现孤独，节奏克制。',
  },
  origin: 'submitted',
  created_at: createdAt,
});

function makeTask(input: unknown, createdAt = '2026-11-17T10:00:00.000Z'): Task {
  return {
    id: 'task-fix3', userId: 'user-1', kind: 'cross_essay_analysis', status: 'running', stage: 'queued',
    input, result: null, idempotencyKey: 'k', completedUnits: 0, totalUnits: 4, attemptCount: 0,
    leaseExpiresAt: null, error: null, createdAt, updatedAt: createdAt,
  };
}

describe('确认契约：asOf 与 expectedRevisionIds（fix round 1）', () => {
  it('planAnalysisUnits 对契约输入直接按固定集合计划，不重新列库', async () => {
    const admin = makeAdmin([], []);
    const plan = await planAnalysisUnits(admin, 'user-1', {
      days: 30,
      asOf: '2026-11-17T09:00:00.000Z',
      expectedRevisionIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
    });
    expect(plan.totalUnits).toBe(4);
    expect(admin.listCalls).toHaveLength(0);
  });

  it('快照固定为确认时的稿件集合：新稿不混入、缺失稿件显式失败', async () => {
    const revisions = [
      paper2Revision('11111111-1111-4111-8111-111111111111', 'essay-1', '2026-11-10T08:00:00.000Z'),
      paper2Revision('22222222-2222-4222-8222-222222222222', 'essay-2', '2026-11-11T08:00:00.000Z'),
      // 范围确认后保存的新稿：绝不允许顶替契约中的 rev-2。
      paper2Revision('33333333-3333-4333-8333-333333333333', 'essay-3', '2026-11-17T09:30:00.000Z'),
    ];
    const admin = makeAdmin(
      [{ id: 'essay-1', title: '甲', level: 'SL', assessment_type: 'paper2' }, { id: 'essay-2', title: '乙', level: 'SL', assessment_type: 'paper2' }, { id: 'essay-3', title: '丙', level: 'SL', assessment_type: 'paper2' }],
      revisions,
      // 范围确认后、任务创建前 rev-2 被删除。
      { missingRevisionIds: ['22222222-2222-4222-8222-222222222222'] },
    );
    const task = makeTask({
      days: 30,
      asOf: '2026-11-17T09:00:00.000Z',
      expectedRevisionIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
    });
    const outcome = await runAnalysisUnit(task, 0, {
      admin: admin as never,
      now: () => new Date('2026-11-17T10:00:00.000Z'),
    });
    expect(outcome.stage).toBe('snapshot_ready');
    const result = outcome.result as {
      essayCount: number;
      asOf: string;
      failures: Array<{ revisionId: string; reason: string }>;
    };
    expect(result.essayCount).toBe(1);
    expect(result.asOf).toBe('2026-11-17T09:00:00.000Z');
    // rev-2 在任务创建前被删除：显式失败，不得换成其他稿。
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].revisionId).toBe('22222222-2222-4222-8222-222222222222');
    // rev-3 新稿不进入快照。
    const snapshotted = admin.snapshotRows.map((row) => row.revision_id);
    expect(snapshotted).toEqual(['11111111-1111-4111-8111-111111111111']);
  });

  it('无契约时保持原有行为：任务创建时刻锚定并取窗口内最新稿', async () => {
    const revisions = [paper2Revision('11111111-1111-4111-8111-111111111111', 'essay-1', '2026-11-10T08:00:00.000Z')];
    const admin = makeAdmin([{ id: 'essay-1', title: '甲', level: 'SL', assessment_type: 'paper2' }], revisions);
    const task = makeTask({ days: 30 }, '2026-11-17T10:00:00.000Z');
    const outcome = await runAnalysisUnit(task, 0, {
      admin: admin as never,
      now: () => new Date('2026-11-17T10:00:00.000Z'),
    });
    const result = outcome.result as { essayCount: number; asOf: string; failures?: unknown[] };
    expect(result.essayCount).toBe(1);
    expect(result.asOf).toBe('2026-11-17T10:00:00.000Z');
    expect(result.failures ?? []).toHaveLength(0);
  });
});
