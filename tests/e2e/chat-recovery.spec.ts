import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, grantPilotAccess, login, seedConversation, seedReport } from './helpers';

// 恢复类测试直接驱动真实任务 API（本地 Supabase + 真实 run/retry/cancel 路由）。
// 评分单元会因缺少真实模型密钥而确定性失败，正好覆盖失败/重试/取消路径。

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

async function seedGradingTask(userId: string, inputOverrides: Record<string, unknown> = {}) {
  const admin = adminClient();
  await grantPilotAccess(userId);
  const { data: essay } = await admin.from('essays')
    .insert({ user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '恢复测试作文' })
    .select().single();
  const input = {
    course: 'language_literature',
    level: 'SL',
    assessmentType: 'paper2',
    question: '比较两位作者如何表现孤独。',
    works: ['作品甲', '作品乙'],
    content: '比较分析正文'.repeat(30),
    essayId: essay!.id,
    ...inputOverrides,
  };
  const { data: task, error } = await admin.from('tasks').insert({
    user_id: userId,
    kind: 'grading',
    status: 'pending',
    idempotency_key: `e2e-${crypto.randomUUID()}`,
    input,
    total_units: 3,
  }).select().single();
  if (error) throw error;
  return { essayId: essay!.id as string, taskId: task!.id as string };
}

function taskObject(taskId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: taskId,
    userId: 'user',
    kind: 'grading',
    status: 'pending',
    stage: 'pending',
    input: {},
    result: {},
    idempotencyKey: 'e2e-key',
    completedUnits: 0,
    totalUnits: 3,
    attemptCount: 1,
    leaseExpiresAt: null,
    error: null,
    createdAt: '2026-11-17T08:00:00.000Z',
    updatedAt: '2026-11-17T08:00:05.000Z',
    ...overrides,
  };
}

function taskCreatedMessage(taskId: string, status: string, stage: string, completedUnits: number) {
  return {
    role: 'assistant' as const,
    content: `批改任务已开始（当前阶段：${stage}）。`,
    structuredContent: {
      kind: 'task_created',
      context: EMPTY_CONTEXT,
      task: taskObject(taskId, { status, stage, completedUnits }),
    },
  };
}

test.describe('长任务恢复', () => {
  test('评分超时自动退避后成功，不重复创建 revision/report', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      const taskId = crypto.randomUUID();
      const conversationId = await seedConversation(student.id, {
        messages: [taskCreatedMessage(taskId, 'running', 'report_pending', 2)],
      });
      const initialTask = taskObject(taskId, {
        status: 'running', stage: 'report_pending', completedUnits: 2, attemptCount: 1,
        result: { revisionId: fixture.revisionId, reportId: fixture.reportId, essayId: fixture.essayId },
      });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        const task = runCalls === 1
          ? { ...initialTask, status: 'pending', stage: 'auto_retry', leaseExpiresAt: new Date(Date.now() + 600).toISOString() }
          : {
            ...initialTask,
            status: 'complete', stage: 'complete', completedUnits: 3, attemptCount: 2, leaseExpiresAt: null,
            result: { ...initialTask.result, totalScore: 24, maxScore: 30 },
          };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ task }) });
      });

      await page.goto(`/chat?c=${conversationId}`);
      await expect(page.locator('.task-status .task-stage')).toHaveText('评分较慢，正在自动重试');
      await expect(page.locator('.task-status')).not.toContainText('任务失败');
      await expect(page.locator('.task-status')).toContainText('批改完成', { timeout: 10_000 });
      expect(runCalls).toBe(2);
      const admin = adminClient();
      const { count: revisionCount } = await admin.from('essay_revisions').select('id', { count: 'exact', head: true }).eq('essay_id', fixture.essayId);
      const { count: reportCount } = await admin.from('reports').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(revisionCount).toBe(2);
      expect(reportCount).toBe(2);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('真实阶段与完成单元数推进；失败保留输入并可安全重试（真实任务 API）', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      // 在页面脚本运行前观察稳定 document；每次重新读取当前阶段并去重。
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
      const input = page.getByLabel('输入消息');
      await input.fill('请不要清空这段输入');

      // 等待确定性失败，然后校验真实阶段序列与完成单元数。
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 30_000 });
      const stages = await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages);
      expect(stages).toContain('稿件已保存');
      expect(stages.indexOf('已保存稿件，等待评分')).toBeGreaterThan(stages.indexOf('稿件已保存'));

      const progress = page.locator('.task-status progress');
      await expect(progress).toHaveAttribute('max', '3');
      await expect(page.locator('.task-status .task-units')).toContainText('已完成 2/3 个单元');
      await expect(page.locator('.task-status [role="alert"]')).not.toBeEmpty();
      await expect(input).toHaveValue('请不要清空这段输入');

      // 阶段变化可被辅助技术读取（polite live region，不抢焦点）。
      await expect(page.locator('.task-status [role="status"].task-live')).toContainText('任务失败');

      // 重试复用原任务边界：点击重试后再次失败，不产生第二个任务。
      // 重试把 stage 重置为进行中状态：失败前的旧阶段文案不得再次出现。
      const stagesBeforeRetry = (await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages)).length;
      await page.getByRole('button', { name: '重试任务' }).click();
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 30_000 });
      const stagesAfterRetry = await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages);
      expect(stagesAfterRetry.slice(stagesBeforeRetry)).not.toContain('已保存稿件，等待评分');
      const { count } = await adminClient().from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(count).toBe(1);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('手动重试显示“重试中”busy 状态，阶段重置后不沿用失败前旧文案', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [taskCreatedMessage(taskId, 'running', 'report_pending', 2)],
      });

      // 观察阶段序列（含 重试中…/等待开始/任务失败）。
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

      // run：第一次立即确定性失败；重试后的 run 先挂起，留出观察“等待开始”的窗口。
      let releaseSecondRun!: () => void;
      const secondRunGate = new Promise<void>((resolve) => { releaseSecondRun = resolve; });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        if (runCalls > 1) await secondRunGate;
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ task: taskObject(taskId, {
            status: 'failed', stage: 'report_pending', completedUnits: 2, error: '生成内容未通过完整性校验',
          }) }),
        });
      });
      // retry：先挂起，观察“重试中”busy 状态，再返回 stage 重置为 queued 的任务。
      let releaseRetry!: () => void;
      const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve; });
      await page.route(`**/api/tasks/${taskId}/retry`, async (route) => {
        await retryGate;
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ task: taskObject(taskId, {
            status: 'pending', stage: 'queued', completedUnits: 2, updatedAt: new Date().toISOString(),
          }) }),
        });
      });

      await page.goto(`/chat?c=${conversationId}`);
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 10_000 });

      const stagesBeforeRetry = (await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages)).length;
      await page.getByRole('button', { name: '重试任务' }).click();
      // 重试请求在途：明确的“重试中”busy 标识，不再沿用失败前旧阶段文案。
      await expect(page.locator('.task-status .task-stage')).toHaveText('重试中…', { timeout: 5_000 });
      await expect(page.locator('.task-status')).toHaveAttribute('aria-busy', 'true');
      await expect(page.locator('.task-status')).not.toContainText('已保存稿件，等待评分');

      // 放行重试：stage 重置为进行中状态（等待开始）；随后重试后的 run 再次确定性失败。
      releaseRetry();
      await expect(page.locator('.task-status .task-stage')).toHaveText('等待开始', { timeout: 5_000 });
      releaseSecondRun();
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 10_000 });
      const stagesAfterRetry = await page.evaluate(() => (window as unknown as { __seenStages: string[] }).__seenStages);
      expect(stagesAfterRetry.slice(stagesBeforeRetry)).toContain('重试中…');
      expect(stagesAfterRetry.slice(stagesBeforeRetry)).toContain('等待开始');
      expect(stagesAfterRetry.slice(stagesBeforeRetry)).not.toContain('已保存稿件，等待评分');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('刷新与重开后恢复同一任务状态', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      await page.goto(`/chat?c=${conversationId}`);
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 30_000 });

      await page.reload();
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 5_000 });
      await expect(page.locator('.task-status .task-units')).toContainText('已完成 2/3 个单元');
      await expect(page.getByRole('button', { name: '重试任务' })).toBeVisible();
      // 恢复后不再自动推进（任务已终态），run 不会被再次触发。
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('取消任务：已生成的数据保留并说明，未执行部分不再运行', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        // 单元执行挂起：任务保持执行中，给取消留出确定窗口。
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      });
      await page.goto(`/chat?c=${conversationId}`);
      await page.getByRole('button', { name: '取消任务' }).click();
      await expect(page.locator('.task-status')).toContainText('已取消');
      await expect(page.locator('.task-status')).toContainText('已生成的稿件与报告已保留');
      // 取消后不再触发新的单元执行。
      const callsAtCancel = runCalls;
      await page.waitForTimeout(500);
      expect(runCalls).toBe(callsAtCancel);

      // 服务端状态确实为 cancelled（真实 API）。
      const { data: row } = await adminClient().from('tasks').select('status').eq('id', taskId).single();
      expect(row!.status).toBe('cancelled');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('取消响应先到后，迟到的 run 响应不得覆盖已取消状态', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      let releaseRun!: () => void;
      const runGate = new Promise<void>((resolve) => { releaseRun = resolve; });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        // 单元执行挂起：响应必然晚于取消落地。
        await runGate;
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ task: taskObject(taskId, { status: 'running', stage: 'revision_saved', completedUnits: 1 }) }),
        });
      });
      await page.route(`**/api/tasks/${taskId}/cancel`, (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ task: taskObject(taskId, { status: 'cancelled', stage: 'cancelled' }) }),
      }));

      await page.goto(`/chat?c=${conversationId}`);
      await page.getByRole('button', { name: '取消任务' }).click();
      await expect(page.locator('.task-status')).toContainText('已取消');

      // 取消已落地，迟到的 run 响应（任务在他处被推进为 running）才返回。
      releaseRun();
      await page.waitForTimeout(600);
      await expect(page.locator('.task-status .task-stage')).toHaveText('已取消');
      await expect(page.locator('.task-status')).toContainText('已生成的稿件与报告已保留');
      // 不重新进入执行：不再触发新的 run，也不重复创建任务。
      expect(runCalls).toBe(1);
      const { count } = await adminClient().from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(count).toBe(1);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('取消后刷新：旧 task_created 快照不得恢复推进（服务端取消持久）', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { essayId, taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      // 首个 run 挂起在闸门后：任务保持 pending，给取消留出确定窗口。
      // 刷新后放行第二个 run 到真实服务端：终态门应直接返回 cancelled，不执行任何单元。
      let releaseRun!: () => void;
      const runGate = new Promise<void>((resolve) => { releaseRun = resolve; });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        await runGate;
        await route.continue();
      });

      await page.goto(`/chat?c=${conversationId}`);
      await page.getByRole('button', { name: '取消任务' }).click();
      await expect(page.locator('.task-status')).toContainText('已取消');
      const { data: cancelledRow } = await adminClient().from('tasks').select('status').eq('id', taskId).single();
      expect(cancelledRow!.status).toBe('cancelled');

      // 消息内的 task_created 快照仍是 pending：刷新后组件按快照挂载并触发一次 run。
      await page.reload();
      await expect.poll(() => runCalls).toBe(2);
      // 刷新恢复：从持久化快照继续运行时显示短暂“任务已恢复”提示（信息性，不阻塞）。
      await expect(page.locator('.task-status .task-resumed')).toContainText('任务已恢复');
      // 迟到的响应未落地前只显示快照阶段，不得自行恢复为执行中。
      await expect(page.locator('.task-status .task-stage')).toHaveText('等待开始');

      // 服务端取消持久：状态保持 cancelled，未执行任何单元。
      const { data: serverRow } = await adminClient().from('tasks').select('status,completed_units').eq('id', taskId).single();
      expect(serverRow!.status).toBe('cancelled');
      expect(serverRow!.completed_units).toBe(0);
      const { count: revisionCount } = await adminClient().from('essay_revisions').select('id', { count: 'exact', head: true }).eq('essay_id', essayId);
      expect(revisionCount).toBe(0);

      // 放行到真实服务端：终态门返回 cancelled，界面自我纠正为已取消。
      releaseRun();
      await expect(page.locator('.task-status .task-stage')).toHaveText('已取消', { timeout: 15_000 });
      await expect(page.locator('.task-status')).toContainText('已生成的稿件与报告已保留');

      // 轮询兜底同样不得触发新的 run：终态后推进与轮询都跳过。
      await page.waitForTimeout(6_000);
      expect(runCalls).toBe(2);
      const { data: finalRow } = await adminClient().from('tasks').select('status,completed_units').eq('id', taskId).single();
      expect(finalRow!.status).toBe('cancelled');
      expect(finalRow!.completed_units).toBe(0);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('网络失败后恢复：推进成功时提示“任务已恢复”并继续到终态', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      // 快照时间取当前时刻：挂载时不判定为“恢复”，只验证网络恢复后的触发。
      const FRESH = new Date().toISOString();
      const conversationId = await seedConversation(student.id, {
        messages: [{
          role: 'assistant' as const,
          content: '批改任务已开始。',
          structuredContent: {
            kind: 'task_created',
            context: EMPTY_CONTEXT,
            task: taskObject(taskId, { status: 'running', stage: 'revision_saved', completedUnits: 1, updatedAt: FRESH }),
          },
        }],
      });
      // GET 与 run 响应统一 updatedAt，避免轮询用真实库状态覆盖路由驱动的状态。
      await page.route(`**/api/tasks/${taskId}`, (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ task: taskObject(taskId, { status: 'running', stage: 'revision_saved', completedUnits: 1, updatedAt: FRESH }) }),
      }));
      let releaseThirdRun!: () => void;
      const thirdRunGate = new Promise<void>((resolve) => { releaseThirdRun = resolve; });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        if (runCalls === 1) return route.abort(); // 断网：请求丢失
        if (runCalls === 2) {
          return route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ task: taskObject(taskId, { status: 'running', stage: 'revision_saved', completedUnits: 1, updatedAt: FRESH }) }),
          });
        }
        // 第三次 run 先挂起：让“任务已恢复”提示保持可见，再放行到终态。
        await thirdRunGate;
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ task: taskObject(taskId, {
            status: 'failed', stage: 'revision_saved', completedUnits: 2, updatedAt: FRESH, error: '生成内容未通过完整性校验',
          }) }),
        });
      });

      await page.goto(`/chat?c=${conversationId}`);
      await expect(page.locator('.task-status .task-error')).toContainText('网络连接暂时不稳定', { timeout: 10_000 });
      // 网络恢复后第一轮推进成功：显示“任务已恢复”，随后推进到终态并自动收起提示。
      await expect(page.locator('.task-status .task-resumed')).toContainText('任务已恢复', { timeout: 15_000 });
      releaseThirdRun();
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 15_000 });
      await expect(page.locator('.task-status .task-resumed')).toHaveCount(0);
      expect(runCalls).toBe(3);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('初始快照为终态时仍对比服务端，多端已推进则自动恢复执行', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [taskCreatedMessage(taskId, 'failed', 'report_pending', 2)],
      });
      const HEALED = '2026-11-17T08:00:10.000Z';
      // 另一设备已重试并推进：服务端 GET 返回 running，而非快照里的 failed。
      await page.route(`**/api/tasks/${taskId}`, (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ task: taskObject(taskId, {
          status: 'running', stage: 'revision_saved', completedUnits: 1, updatedAt: HEALED,
        }) }),
      }));
      let releaseRun!: () => void;
      const runGate = new Promise<void>((resolve) => { releaseRun = resolve; });
      let runCalls = 0;
      await page.route(`**/api/tasks/${taskId}/run`, async (route) => {
        runCalls += 1;
        await runGate;
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ task: taskObject(taskId, {
            status: 'failed', stage: 'report_pending', completedUnits: 2, updatedAt: HEALED, error: '生成内容未通过完整性校验',
          }) }),
        });
      });

      await page.goto(`/chat?c=${conversationId}`);
      // 终态快照不被永久锁定：服务端对比后恢复到执行中状态并继续推进。
      await expect.poll(() => runCalls).toBe(1);
      await expect(page.locator('.task-status .task-stage')).toHaveText('稿件已保存');
      await expect(page.locator('.task-status')).not.toContainText('任务失败');
      releaseRun();
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 10_000 });
      expect(runCalls).toBe(1);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('断网期间报错但保留输入；恢复网络后续跑同一任务，不产生重复任务', async ({ page, context }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const { taskId } = await seedGradingTask(student.id);
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      await page.goto(`/chat?c=${conversationId}`);
      const input = page.getByLabel('输入消息');
      await input.fill('断网也不许清空');

      await context.setOffline(true);
      await expect(page.locator('.task-status .task-error')).toContainText('网络连接暂时不稳定', { timeout: 15_000 });
      await expect(input).toHaveValue('断网也不许清空');

      await context.setOffline(false);
      // 网络恢复后自动续跑同一任务直至确定性失败。
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 45_000 });
      const { count } = await adminClient().from('tasks').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(count).toBe(1);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('重复点击重试只提交一次', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      // 输入不合法 → 单元 0 立刻确定性失败，无需模型。
      const { taskId } = await seedGradingTask(student.id, { content: '短' });
      const conversationId = await seedConversation(student.id, { messages: [taskCreatedMessage(taskId, 'pending', 'pending', 0)] });

      let retryCalls = 0;
      await page.route(`**/api/tasks/${taskId}/retry`, async (route) => {
        retryCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue();
      });
      await page.goto(`/chat?c=${conversationId}`);
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 15_000 });

      const button = page.getByRole('button', { name: '重试任务' });
      await button.click();
      await button.click({ force: true });
      await expect.poll(() => retryCalls).toBe(1);
      await expect(page.locator('.task-status')).toContainText('任务失败', { timeout: 15_000 });
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('登录过期时重新登录链接保留当前对话深链 ?c=', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const conversationId = await seedConversation(student.id, { messages: [{ role: 'user', content: '之前的消息' }] });
      await page.route('**/api/chat', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: '请先登录' }) }));
      await page.goto(`/chat?c=${conversationId}`);

      await page.getByLabel('输入消息').fill('登录过期前的输入');
      await page.getByRole('button', { name: '发送' }).click();
      const relogin = page.getByRole('link', { name: '重新登录' });
      await expect(relogin).toBeVisible();
      const href = await relogin.getAttribute('href');
      expect(href).toContain(`next=${encodeURIComponent(`/chat?c=${conversationId}`)}`);
      await expect(page.getByLabel('输入消息')).toHaveValue('登录过期前的输入');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('?revise= 发送成功后刷新不再重填旧稿', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      const bodies: Array<{ contextObject?: { type: string; id: string } }> = [];
      await page.route('**/api/chat', (route) => {
        bodies.push(route.request().postDataJSON() as { contextObject?: { type: string; id: string } });
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: '11111111-2222-3333-4444-555555555555',
            userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
            assistantMessageId: crypto.randomUUID(),
            replayed: false, warning: null, message: '收到，我来批改。',
            decision: { kind: 'reply', message: '收到，我来批改。', context: EMPTY_CONTEXT },
          }),
        });
      });

      await page.goto(`/chat?revise=${fixture.revisionId}`);
      const input = page.getByLabel('输入消息');
      await expect(input).not.toHaveValue('');

      await input.fill('帮我批改这篇');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(page.getByText('收到，我来批改。')).toBeVisible();
      expect(page.url()).not.toContain('revise=');
      // 旧入口的首条消息必须把当前作文带给服务端播种（归属服务端重新校验）。
      expect(bodies[0]?.contextObject).toEqual({ type: 'essay', id: fixture.essayId });

      await page.reload();
      await expect(page.getByLabel('输入消息')).toHaveValue('');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('网络失败后重试复用同一 clientRequestId，成功后才更换', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const requestIds: string[] = [];
      let attempt = 0;
      await page.route('**/api/chat', (route) => {
        const body = route.request().postDataJSON() as { clientRequestId?: string };
        requestIds.push(body.clientRequestId ?? '');
        attempt += 1;
        if (attempt === 1) return route.abort();
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: '11111111-2222-3333-4444-555555555555',
            userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
            assistantMessageId: crypto.randomUUID(),
            replayed: false, warning: null, message: '收到，我来批改。',
            decision: { kind: 'reply', message: '收到，我来批改。', context: EMPTY_CONTEXT },
          }),
        });
      });

      await page.goto('/chat');
      const input = page.getByLabel('输入消息');
      await input.fill('帮我批改这篇 Paper 2');
      await page.getByRole('button', { name: '发送' }).click();
      // 首次请求在网络层丢失：输入保留，可原样重发。
      await expect(page.getByLabel('输入消息')).toHaveValue('帮我批改这篇 Paper 2');

      await page.getByRole('button', { name: '发送' }).click();
      await expect(page.getByText('收到，我来批改。')).toBeVisible();
      expect(requestIds.length).toBe(2);
      expect(requestIds[1]).toBe(requestIds[0]);

      // 成功后更换 request id：下一条消息不得复用旧 id。
      await input.fill('作者意图怎么写？');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(page.getByText('收到，我来批改。')).toHaveCount(2);
      expect(requestIds.length).toBe(3);
      expect(requestIds[2]).not.toBe(requestIds[0]);
    } finally {
      await deleteStudent(student.id);
    }
  });
});
