import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedReport } from './helpers';

// 旧长表单已按 spec §4.1 移除：卷别/级别切换、上传与进度改由统一聊天流程承载。

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };
const TASK_ID = '22222222-3333-4444-5555-666666666666';

function taskFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: TASK_ID, userId: 'user', kind: 'grading', status: 'running', stage: 'report_pending',
    input: {}, result: {}, idempotencyKey: 'e2e-key', completedUnits: 2, totalUnits: 3,
    attemptCount: 1, leaseExpiresAt: null, error: null,
    createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:00:05.000Z',
    ...overrides,
  };
}

test('学生切换卷别与级别、上传作文并立即看到真实任务阶段', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);

    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as { content: string };
      if (body.content.includes('HL')) {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: '11111111-2222-3333-4444-555555555555',
            userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001', assistantMessageId: 'aaaaaaaa-0000-0000-0000-000000000002',
            replayed: false, warning: null,
            message: '还需要补齐：\n- HL Paper 1 必须提供两篇应答，请补充第二篇。',
            decision: { kind: 'clarification', context: EMPTY_CONTEXT, missing: ['HL Paper 1 必须提供两篇应答，请补充第二篇。'] },
          }),
        });
      }
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          userMessageId: 'aaaaaaaa-0000-0000-0000-000000000003', assistantMessageId: 'aaaaaaaa-0000-0000-0000-000000000004',
          replayed: false, warning: null,
          message: '已收到作文，正在检索资料并逐条评分。',
          decision: { kind: 'task_created', context: EMPTY_CONTEXT, task: taskFixture(), essayId: fixture.essayId },
        }),
      });
    });
    await page.route(`**/api/tasks/${TASK_ID}/run`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          task: taskFixture({
            status: 'complete', stage: 'complete', completedUnits: 3,
            result: { reportId: fixture.reportId, essayId: fixture.essayId, totalScore: 24, maxScore: 30 },
          }),
        }),
      });
    });

    await page.goto('/chat');
    const input = page.getByLabel('输入消息');

    // 切换到 HL Paper 1：系统识别后立刻指出缺第二篇应答。
    await page.locator('#chat-attachment').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('比较分析正文'.repeat(30)) });
    await expect(page.getByText(/已读取 \d+ 个字符/)).toBeVisible();
    await input.fill('帮我批改这篇 Paper 1，HL。');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.locator('.clarification-list')).toContainText('HL Paper 1 必须提供两篇应答，请补充第二篇。');

    // 改回 Paper 2 SL 并补齐信息：任务立即创建并显示真实阶段（无虚假百分比）。
    await input.fill('改成 Paper 2，SL。所答题目：比较两位作者如何表现孤独。作品一：作品甲。作品二：作品乙。正文见附件。');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.locator('.task-status')).toBeVisible();
    await expect(page.locator('.task-status .task-stage')).toContainText('已保存稿件，等待评分');
    const progress = page.locator('.task-status progress');
    await expect(progress).toHaveAttribute('max', '3');
    await expect.poll(async () => progress.evaluate((el) => (el as HTMLProgressElement).value)).toBe(3);

    // 完成后直接进入报告摘要，并可打开完整报告页。
    await expect(page.locator('.report-card .report-card-score')).toHaveText('24 / 30');
    await page.locator('.report-card').getByRole('link', { name: '报告页打开' }).click();
    await expect(page).toHaveURL(new RegExp(`/reports/${fixture.reportId}`));
    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
  } finally {
    await deleteStudent(student.id);
  }
});
