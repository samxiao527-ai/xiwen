import { expect, test } from '@playwright/test';
import { adminClient, bindReportCredit, createStudent, deleteStudent, grantReportCredits, login, sampleReport, seedConversation, seedReport } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

const TASK_ID = '22222222-3333-4444-5555-666666666666';

const REPORT_DRAFT = {
  course: 'language_literature', assessmentType: 'paper2', level: 'SL',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};

function taskFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: TASK_ID,
    userId: 'user',
    kind: 'grading',
    status: 'running',
    stage: 'report_pending',
    input: {},
    result: {},
    idempotencyKey: 'e2e-key',
    completedUnits: 2,
    totalUnits: 3,
    attemptCount: 1,
    leaseExpiresAt: null,
    error: null,
    createdAt: '2026-11-17T08:00:00.000Z',
    updatedAt: '2026-11-17T08:00:05.000Z',
    ...overrides,
  };
}

function chatJson(message: string, decision: Record<string, unknown>) {
  return {
    conversationId: '11111111-2222-3333-4444-555555555555',
    userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
    assistantMessageId: crypto.randomUUID(),
    replayed: false,
    warning: null,
    message,
    decision: { context: EMPTY_CONTEXT, ...decision },
  };
}

test.describe('对话内批改', () => {
  test('完整评分诉求提供独立报告入口，不创建聊天评分任务', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      let taskRunRequested = false;
      await page.route('**/api/chat', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(chatJson('这需要生成详细报告。评分、段落批注和修改建议会在独立报告中呈现。', {
          kind: 'reply', structured: { reportHandoff: true, reportDraft: REPORT_DRAFT },
        })),
      }));
      await page.route('**/api/tasks/*/run', (route) => {
        taskRunRequested = true;
        return route.abort();
      });
      await page.goto('/chat');
      await page.getByLabel('输入消息').fill('帮我批改这篇 Paper 2，SL，给出完整 Criterion A–D 评分。');
      await page.getByRole('button', { name: '发送' }).click();
      const handoff = page.getByRole('link', { name: '前往详细报告' });
      await expect(handoff).toBeVisible();
      expect(taskRunRequested).toBe(false);
      await expect(page.locator('.task-status')).toHaveCount(0);
      await handoff.click();
      await expect(page).toHaveURL('/reports/new');
      await expect(page.locator('#paper2-content')).toHaveValue(REPORT_DRAFT.content);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('报告入口在客户端历史与服务端首屏恢复，并携带完整草稿', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const conversationId = await seedConversation(student.id, {
        title: '历史报告交接',
        messages: [{
          role: 'assistant', content: '详细报告入口已准备好。',
          structuredContent: { kind: 'reply', context: EMPTY_CONTEXT, structured: { reportHandoff: true, reportDraft: REPORT_DRAFT } },
        }],
      });
      await page.goto('/chat');
      await page.locator('.conversation-sidebar .conversation-item', { hasText: '历史报告交接' }).click();
      const handoff = page.getByRole('link', { name: '前往详细报告' });
      await expect(handoff).toBeVisible();
      await expect(page).toHaveURL(`/chat?c=${conversationId}`);

      await page.reload();
      await expect(page.getByRole('link', { name: '前往详细报告' })).toBeVisible();
      await page.getByRole('link', { name: '前往详细报告' }).click();
      await expect(page).toHaveURL('/reports/new');
      await expect(page.locator('#paper2-content')).toHaveValue(REPORT_DRAFT.content);
      await expect(page.locator('#paper2-question')).toHaveValue(REPORT_DRAFT.question);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('失败重放保留请求标识并恢复嵌套报告交接，不创建任务', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const requestIds: string[] = [];
      let attempts = 0;
      let taskRunRequested = false;
      await page.route('**/api/chat', (route) => {
        const body = route.request().postDataJSON() as { clientRequestId?: string };
        requestIds.push(body.clientRequestId ?? '');
        attempts += 1;
        if (attempts === 1) return route.abort();
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            ...chatJson('重放成功，详细报告入口已恢复。', {
              kind: 'reply', structured: { reportHandoff: true, reportDraft: REPORT_DRAFT },
            }),
            replayed: true,
          }),
        });
      });
      await page.route('**/api/tasks/*/run', (route) => {
        taskRunRequested = true;
        return route.abort();
      });
      await page.goto('/chat');
      await page.getByLabel('输入消息').fill('帮我生成完整详细报告。');
      await page.getByRole('button', { name: '发送' }).click();
      await page.getByRole('button', { name: '重新生成' }).click();
      const handoff = page.getByRole('link', { name: '前往详细报告' });
      await expect(handoff).toBeVisible();
      expect(requestIds).toHaveLength(2);
      expect(requestIds[0]).toBeTruthy();
      expect(requestIds[1]).toBe(requestIds[0]);
      expect(taskRunRequested).toBe(false);
      await expect(page.locator('.task-status')).toHaveCount(0);
      await handoff.click();
      await expect(page.locator('#paper2-content')).toHaveValue(REPORT_DRAFT.content);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('对话内报告最多只展示三条建议', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const admin = adminClient();
      const { data: essay } = await admin.from('essays').insert({ user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '建议上限测试' }).select().single();
      const { data: revision } = await admin.from('essay_revisions').insert({ essay_id: essay!.id, user_id: student.id, revision_number: 1, input: { course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '比较孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20) } }).select().single();
      const report = sampleReport(student.id);
      report.suggestions = [1, 2, 3, 4].map((index) => ({ responseIndex: 0, paragraph: index, problem: `第${index}条建议问题`, action: `第${index}条修改动作` }));
      const { data: reportRow } = await admin.from('reports').insert({ revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: 24, max_score: 30, guide_version: 'language-literature-2021', report }).select().single();
      await grantReportCredits(student.id, 1);
      await bindReportCredit(student.id, reportRow!.id);

      const conversationId = await seedConversation(student.id, {
        messages: [{
          role: 'assistant',
          content: '批改完成：总分 24/30。',
          structuredContent: {
            kind: 'task_created',
            context: EMPTY_CONTEXT,
            task: taskFixture({ status: 'complete', stage: 'complete', completedUnits: 3, result: { reportId: reportRow!.id, essayId: essay!.id, totalScore: 24, maxScore: 30 } }),
            reportId: reportRow!.id,
            essayId: essay!.id,
          },
        }],
      });
      await page.goto(`/chat?c=${conversationId}`);
      await page.waitForLoadState('networkidle');

      const card = page.locator('.report-card');
      await expect(card).toBeVisible();
      // 摘要最多展示三条建议（服务端返回四条时也只取前三）。
      await expect(card.locator('.report-suggestions li')).toHaveCount(3);
      await expect(card).toContainText('第1条建议问题');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('移动端：报告卡触控目标至少 44px、无横向溢出、键盘可展开', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [{
          role: 'assistant',
          content: '批改完成：总分 24/30。',
          structuredContent: {
            kind: 'task_created',
            context: EMPTY_CONTEXT,
            task: taskFixture({ status: 'complete', stage: 'complete', completedUnits: 3, result: { reportId: fixture.reportId, essayId: fixture.essayId, totalScore: 24, maxScore: 30 } }),
            reportId: fixture.reportId,
            essayId: fixture.essayId,
          },
        }],
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/chat?c=${conversationId}`);
      await page.waitForLoadState('networkidle');

      const card = page.locator('.report-card');
      await expect(card).toBeVisible();
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(hasOverflow).toBe(false);
      // 先展开 details，再只测量实际可见目标的真实矩形，不用 CSS 最小值代替布局结果。
      const summary = card.locator('details.report-details summary');
      await summary.focus();
      await expect(summary).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(card).toContainText('理解、了解与诠释');
      await expect(card.locator('details.report-details')).toHaveAttribute('open', '');

      const targets = await card.locator('button, summary, a').evaluateAll((els) =>
        els.filter((el) => el.getClientRects().length > 0).map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            label: el.textContent?.trim() ?? el.tagName,
            width: rect.width,
            height: rect.height,
          };
        }));
      expect(targets.length).toBeGreaterThan(0);
      for (const target of targets) {
        expect(target.width, `${target.label} width`).toBeGreaterThanOrEqual(44);
        expect(target.height, `${target.label} height`).toBeGreaterThanOrEqual(44);
      }
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('多报告卡对话中导出只打印目标报告，且不打断其他报告的阅读状态', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const admin = adminClient();
      // 两篇作文、两份完整报告（不同标题与总分），同一会话内各挂一张报告卡。
      await grantReportCredits(student.id, 8);
      async function seedEssayReport(title: string, totalScore: number) {
        const { data: essay } = await admin.from('essays').insert({ user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title }).select().single();
        const { data: revision } = await admin.from('essay_revisions').insert({ essay_id: essay!.id, user_id: student.id, revision_number: 1, input: { course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '比较孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20) } }).select().single();
        const report = sampleReport(student.id);
        report.totalScore = totalScore;
        report.responses = [{ ...report.responses[0], score: totalScore }];
        const { data: reportRow } = await admin.from('reports').insert({ revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: totalScore, max_score: 30, guide_version: 'language-literature-2021', report }).select().single();
        await bindReportCredit(student.id, reportRow!.id);
        return { essayId: essay!.id as string, reportId: reportRow!.id as string };
      }
      const reportA = await seedEssayReport('叙事视角练习', 21);
      const reportB = await seedEssayReport('意象分析练习', 24);
      const taskMessage = (item: { essayId: string; reportId: string }, score: number) => ({
        role: 'assistant' as const,
        content: `批改完成：总分 ${score}/30。`,
        structuredContent: {
          kind: 'task_created',
          context: EMPTY_CONTEXT,
          task: {
            id: crypto.randomUUID(), userId: student.id, kind: 'grading', status: 'complete', stage: 'complete',
            input: {}, result: { reportId: item.reportId, essayId: item.essayId, totalScore: score, maxScore: 30 },
            idempotencyKey: 'k', completedUnits: 3, totalUnits: 3, attemptCount: 1, leaseExpiresAt: null, error: null,
            createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:05:00.000Z',
          },
          reportId: item.reportId,
          essayId: item.essayId,
        },
      });
      const conversationId = await seedConversation(student.id, {
        messages: [taskMessage(reportA, 21), taskMessage(reportB, 24)],
      });
      await page.goto(`/chat?c=${conversationId}`);

      const cardA = page.locator('.report-card', { hasText: '21 / 30' });
      const cardB = page.locator('.report-card', { hasText: '24 / 30' });
      await expect(cardA).toBeVisible();
      await expect(cardB).toBeVisible();

      // 用户先展开了报告 B 的完整报告（阅读状态必须被保留）。
      await cardB.locator('details.report-details > summary').click();
      await expect(cardB).toContainText('意象分析练习');
      await expect(cardA.locator('details.report-details')).not.toHaveAttribute('open', '');

      // 导出报告 A：打印媒体下只输出 A，B 不出现。
      await cardA.getByRole('button', { name: '导出 PDF' }).click();
      await page.emulateMedia({ media: 'print' });
      await expect(page.locator('.chat-composer-area')).toBeHidden();
      await expect(cardA).toBeVisible();
      await expect(cardA).toContainText('叙事视角练习');
      await expect(cardB).toBeHidden();
      await page.emulateMedia({ media: 'screen' });

      // 打印结束后恢复原页面与各 details 状态：A 回到收起，B 保持展开。
      await page.waitForTimeout(3_200);
      await expect(cardA.locator('details.report-details')).not.toHaveAttribute('open', '');
      await expect(cardB.locator('details.report-details')).toHaveAttribute('open', '');
      await expect(cardA).toBeVisible();
      await expect(cardB).toBeVisible();
      await expect(cardB).toContainText('意象分析练习');
    } finally {
      await deleteStudent(student.id);
    }
  });
});
