import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedReport } from './helpers';

// 完整旅程：报告页 → 修改稿表单 → 打印 → 携带报告上下文的对话答疑。

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

test('登录到报告、修改稿、打印与带出处答疑的完整旅程', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);

    // 历史报告入口：从报告页进入，完整上下文（分数、轨迹、出处）可用。
    await page.goto(`/reports/${fixture.reportId}`);
    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    await expect(page.getByText('第 1 稿', { exact: true })).toBeVisible();
    await expect(page.getByText('+3')).toBeVisible();

    // 修改稿入口回到独立报告表单：预填正文并明确再次批改的扣次。
    await page.getByRole('link', { name: '按建议修改' }).click();
    await expect(page).toHaveURL(new RegExp(`/reports/new\\?revise=${fixture.revisionId}`));
    await expect(page.getByLabel('作文正文 *')).not.toHaveValue('');
    await expect(page.getByRole('button', { name: '重新批改，消耗 1 次' })).toBeVisible();

    // 打印：导航与操作隐藏，版心不溢出。
    await page.goto(`/reports/${fixture.reportId}`);
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('navigation', { name: '产品导航' })).toBeHidden();
    await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
    await page.emulateMedia({ media: 'screen' });

    // 旧报告进入对话继续讨论，上下文标识准确。
    await page.getByRole('link', { name: '针对此报告提问' }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?report=${fixture.reportId}`));
    await expect(page.locator('.context-badge')).toContainText('《作品甲》与《作品乙》：孤独的呈现');
    await expect(page.locator('.context-badge')).toContainText('报告');

    // 带出处答疑：同一输入框提问，出处从阅读层打开。
    const answer = '用作者选择如何建构意义来组织分析。';
    await page.route('**/api/chat', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        conversationId: '11111111-2222-3333-4444-555555555555',
        userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001', assistantMessageId: crypto.randomUUID(),
        replayed: false, warning: null, message: answer,
        decision: {
          kind: 'reply', message: answer, context: EMPTY_CONTEXT,
          structured: {
            qa: {
              kind: 'answer',
              claims: [{ text: answer, citations: [{ chunkId: 'knowledge-1', sourceId: 'paper1-guide-2025', title: '非文学文本的分析技巧', pageStart: 26, pageEnd: 26, excerpt: '分析作者选择时，要联系形式特征与意义建构。', kind: 'textbook' }] }],
              paragraphFeedback: null,
            },
          },
        },
      }),
    }));
    await page.getByLabel('输入消息').fill('怎样组织分析段落？');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.getByText(answer)).toBeVisible();
    await page.getByRole('button', { name: '出处 1：《非文学文本的分析技巧》第 26 页' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('分析作者选择时，要联系形式特征与意义建构。')).toBeVisible();
    await page.getByRole('button', { name: '关闭出处' }).click();
  } finally {
    await deleteStudent(student.id);
  }
});
