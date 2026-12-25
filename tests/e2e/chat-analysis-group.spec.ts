import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, seedConversation, seedEssayGroup } from './helpers';
import { ESSAY_GROUP_FIXTURES, fixtureRevisionContent } from './fixtures/essay-group';

// 可复核作文组 fixtures（重复问题/例外/进步）+ 第二用户隔离。
// 真实任务 API 驱动：快照单元（无需模型）真实执行，逐篇观察单元因本地
// 未配置真实模型 key 确定性失败，最终单元必须显式标记「分析不完整」，不得写成完整结论。

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

async function seedAnalysisTask(userId: string) {
  const admin = adminClient();
  const { data: task, error } = await admin.from('tasks').insert({
    user_id: userId,
    kind: 'cross_essay_analysis',
    status: 'pending',
    idempotency_key: `e2e-${crypto.randomUUID()}`,
    input: { days: 30, revisions: 'latest' },
    total_units: ESSAY_GROUP_FIXTURES.length + 2,
  }).select().single();
  if (error) throw error;
  return task!.id as string;
}

function analysisTaskCreatedMessage(taskId: string) {
  return {
    role: 'assistant' as const,
    content: '分析任务已开始（当前阶段：等待开始）。',
    structuredContent: {
      kind: 'task_created',
      context: EMPTY_CONTEXT,
      task: {
        id: taskId,
        userId: 'user',
        kind: 'cross_essay_analysis',
        status: 'pending',
        stage: 'pending',
        input: {},
        result: {},
        idempotencyKey: 'e2e-key',
        completedUnits: 0,
        totalUnits: ESSAY_GROUP_FIXTURES.length + 2,
        attemptCount: 1,
        leaseExpiresAt: null,
        error: null,
        createdAt: '2026-11-18T08:00:00.000Z',
        updatedAt: '2026-11-18T08:00:05.000Z',
      },
    },
  };
}

test.describe('可复核作文组 fixtures 与第二用户隔离', () => {
  test('真实分析任务快照固定本用户 fixtures；逐篇失败显式标记不完整；第二用户作文不混入', async ({ page }) => {
    const student = await createStudent();
    const other = await createStudent();
    try {
      await login(page, student.email, student.password);
      // 两位用户种植完全相同的作文组：任何混入都会使快照数量或归属出错。
      const group = await seedEssayGroup(student.id);
      const otherGroup = await seedEssayGroup(other.id);
      const taskId = await seedAnalysisTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [analysisTaskCreatedMessage(taskId)] });

      // 在页面脚本运行前观察稳定 document；每次重新读取当前阶段，避免 keyed 节点替换漏记。
      await page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { __seenStages: string[] }).__seenStages = seen;
        let previous = '';
        const capture = () => {
          const stage = document.querySelector('.task-status .task-stage')?.textContent?.trim() ?? '';
          if (stage && stage !== previous) {
            seen.push(stage);
            previous = stage;
          }
        };
        new MutationObserver(capture).observe(document, { childList: true, characterData: true, subtree: true });
        capture();
      });

      await page.goto(`/chat?c=${conversationId}`);
      const taskCard = page.locator('.task-status');
      await expect(taskCard).toContainText('跨作文分析');

      // 快照单元（无需模型）真实落地；随后三篇观察确定性失败，最终单元给出不完整结果。
      await expect(page.locator('.analysis-result .analysis-incomplete')).toContainText('本次分析不完整', { timeout: 90_000 });
      await expect(page.locator('.analysis-result .analysis-incomplete')).toContainText('未能读取');
      const stages = await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages);
      expect(stages).toContain('已确认本次分析的作文范围');
      const observed = stages.filter((stage) => /^已阅读第 \d+\/3 篇作文$/.test(stage));
      expect(observed.length).toBeGreaterThan(0);
      const firstObserved = stages.findIndex((stage) => /^已阅读第/.test(stage));
      expect(stages.indexOf('已确认本次分析的作文范围')).toBeLessThan(firstObserved);

      // 任务真实完成但标记不完整；进度条与单元数来自真实任务行。
      const { data: taskRow } = await adminClient().from('tasks').select('status,completed_units,total_units,result').eq('id', taskId).single();
      expect(taskRow!.status).toBe('complete');
      expect(taskRow!.completed_units).toBe(taskRow!.total_units);
      const analysis = (taskRow!.result as { analysis: { complete: boolean; incomplete: string[] } }).analysis;
      expect(analysis.complete).toBe(false);
      expect(analysis.incomplete.length).toBeGreaterThan(0);

      // 快照只含本用户三篇最新稿：fixture 组（A 第 2 稿、B、C），第二用户的同题作文不得混入。
      const { data: snapshotRows } = await adminClient().from('analysis_task_revisions').select('revision_id').eq('task_id', taskId);
      const snapshotIds = (snapshotRows ?? []).map((row) => row.revision_id as string).sort();
      const expectedIds = [
        group.revisionIds.essayA[1],
        group.revisionIds.essayB[0],
        group.revisionIds.essayC[0],
      ].sort();
      expect(snapshotIds).toEqual(expectedIds);
      const otherIds = Object.values(otherGroup.revisionIds).flat();
      for (const revisionId of snapshotIds) expect(otherIds).not.toContain(revisionId);
    } finally {
      await deleteStudent(student.id);
      await deleteStudent(other.id);
    }
  });

  test('fixtures 原文可直接复核：种植问题在稿件中逐字存在', async () => {
    // 静态自证（不依赖运行环境）：人工复核的锚点——重复问题、例外、进步都写在原文里。
    const essayA = ESSAY_GROUP_FIXTURES.find((essay) => essay.key === 'essayA')!;
    const essayB = ESSAY_GROUP_FIXTURES.find((essay) => essay.key === 'essayB')!;
    const essayC = ESSAY_GROUP_FIXTURES.find((essay) => essay.key === 'essayC')!;
    const rev1 = fixtureRevisionContent(essayA, 1);
    const rev2 = fixtureRevisionContent(essayA, 2);
    const contentB = fixtureRevisionContent(essayB, 1);
    const contentC = fixtureRevisionContent(essayC, 1);
    // 重复问题1（手法罗列）：A 第 1 稿与 B 各有 3 处「使用了」。
    expect(rev1.match(/使用了/g)?.length).toBeGreaterThanOrEqual(3);
    expect(contentB.match(/使用了/g)?.length).toBeGreaterThanOrEqual(3);
    // 例外：C 不以罗列手法开篇，且每处引用后紧跟功能解释。
    expect(contentC).not.toContain('使用了');
    expect(contentC).toContain('暗示时间在此失去意义');
    // 进步：A 第 2 稿引入明确的段间衔接，且不再罗列手法。
    expect(rev2).toContain('其次');
    expect(rev2).toContain('因此');
    expect(rev2).not.toContain('使用了');
    // 持续问题：A 第 2 稿仍引用而不解释引文功能（引文独立成段，后文未展开）。
    expect(rev2).toContain('他数着潮声，像数着欠下的债');
  });
});
