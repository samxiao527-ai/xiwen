import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, grantPilotAccess, login } from './helpers';

async function fillPaper1(page: import('@playwright/test').Page) {
  await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
  await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
  await page.locator('#content-0').fill('作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。');
}

test('相同作文仅对任务取消更换幂等键，其他冲突重试仍复用', async ({ page }) => {
  const student = await createStudent();
  try {
    await grantPilotAccess(student.id);
    await login(page, student.email, student.password);
    await page.goto('/reports/new');
    await fillPaper1(page);

    let code = 'attempt_conflict';
    const keys: string[] = [];
    await page.route('**/api/reports', async (route) => {
      const body = route.request().postDataJSON() as { idempotencyKey: string };
      keys.push(body.idempotencyKey);
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: code === 'task_cancelled' ? '任务已取消' : '权益状态发生冲突', code }),
      });
    });

    const submit = page.getByRole('button', { name: '生成详细报告' });
    const error = page.locator('.composer .status-message');
    await submit.click();
    await expect(error).toBeVisible();
    await submit.click();
    await expect(error).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);

    code = 'task_cancelled';
    await submit.click();
    await expect(error).toBeVisible();
    await submit.click();
    await expect(error).toBeVisible();
    expect(keys).toHaveLength(4);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
  } finally {
    await deleteStudent(student.id);
  }
});


// 仅验证授权客户端的 mocked API 请求形状，不代表服务端授权提交全链路。
test('授权客户端 mocked API 请求不含个人扣次或购买参数', async ({ page }) => {
  const student = await createStudent();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  try {
    await grantPilotAccess(student.id);
    await login(page, student.email, student.password);
    await page.goto('/reports/new');
    await fillPaper1(page);

    const submit = page.getByRole('button', { name: '生成详细报告', exact: true });
    await expect(submit).toBeEnabled();
    const composerText = await page.locator('.composer').innerText();
    expect(composerText).not.toMatch(/本次消耗|剩余 \d+ 次|消耗 1 次|99 元|699 元|购买|套餐/);

    await page.route('**/api/reports', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reportId: 'controlled-pilot-report' }),
    }));
    const requestPromise = page.waitForRequest('**/api/reports');
    await submit.click();
    const request = await requestPromise;
    const body = request.postDataJSON() as Record<string, unknown>;
    expect(body).toHaveProperty('idempotencyKey');
    expect(body).not.toHaveProperty('remainingCredits');
    expect(JSON.stringify(body)).not.toMatch(/credits|sku|payment/i);
    expect(requests.some((url) => url.includes('/api/billing/'))).toBe(false);
  } finally {
    await deleteStudent(student.id);
  }
});

test('未授权用户实际上传并保存草稿，学习答疑返回入口保留且 390px 无横向溢出', async ({ page }) => {
  const student = await createStudent();
  const uploadedText = '这份上传作文用于验证未授权用户仍能保存草稿，正文包含足够完整的分析内容。';
  try {
    await login(page, student.email, student.password);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/reports/new');

    await expect(page.getByText(/机构试点功能，请联系机构管理员开通/)).toBeVisible();
    await expect(page.getByRole('button', { name: '生成详细报告', exact: true })).toBeDisabled();
    await expect(page.getByRole('link', { name: '返回学习答疑' })).toHaveAttribute('href', '/chat');
    await expect(page.locator('body')).not.toContainText('免费答疑');

    await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
    await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
    await page.locator('#upload-0').setInputFiles({
      name: 'pilot-draft.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(uploadedText, 'utf8'),
    });
    await expect(page.locator('#content-0')).toHaveValue(uploadedText, { timeout: 15_000 });
    await expect(page.getByRole('status').filter({ hasText: /已读取 \d+ 个字符/ })).toBeVisible();

    const draftResponsePromise = page.waitForResponse((response) => (
      response.url().endsWith('/api/drafts') && response.request().method() === 'POST'
    ));
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    const draftResponse = await draftResponsePromise;
    expect(draftResponse.status()).toBe(200);
    const draft = await draftResponse.json() as { essayId?: string; revisionId?: string };
    expect(draft.essayId).toBeTruthy();
    expect(draft.revisionId).toBeTruthy();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();

    const { data: stored, error } = await adminClient().from('essay_revisions')
      .select('input, origin, user_id').eq('id', draft.revisionId).single();
    expect(error).toBeNull();
    expect(stored?.user_id).toBe(student.id);
    expect(stored?.origin).toBe('saved_draft');
    const input = stored?.input as {
      responses: Array<{ sourceText: string; guidingQuestion: string; content: string }>;
    };
    expect(input.responses[0].sourceText).toBe('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
    expect(input.responses[0].guidingQuestion).toBe('作者如何通过意象表现归乡经验？');
    expect(input.responses[0].content).toBe(uploadedText);

    await expect(page.getByRole('button', { name: '生成详细报告', exact: true })).toBeDisabled();
    await expect(page.getByText(/99 元|699 元|购买|套餐|本次消耗/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await deleteStudent(student.id);
  }
});
