import { expect, test, type Page } from '@playwright/test';
import { createStudent, deleteStudent, login } from './helpers';

async function openComposer(page: Page) {
  const student = await createStudent();
  await login(page, student.email, student.password);
  await page.goto('/reports/new');
  await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
  await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
  await page.locator('#content-0').fill('作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。');
  return student;
}

test('保存失败保留输入，成功后续保存复用 essayId，编辑清除成功提示', async ({ page }) => {
  const student = await openComposer(page);
  const essayId = crypto.randomUUID();
  const revisionId = crypto.randomUUID();
  const bodies: Array<Record<string, unknown>> = [];
  let attempts = 0;
  let reportRequests = 0;
  try {
    await page.route('**/api/reports', async (route) => {
      reportRequests += 1;
      await route.abort();
    });
    await page.route('**/api/drafts', async (route) => {
      attempts += 1;
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      if (attempts === 1) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: '草稿服务暂时繁忙，请稍后重试' }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ essayId, revisionId }) });
    });

    const save = page.getByRole('button', { name: '保存草稿', exact: true });
    const original = await page.locator('#content-0').inputValue();
    await save.click();
    await expect(page.getByText('草稿服务暂时繁忙，请稍后重试')).toBeVisible();
    await expect(page.locator('#content-0')).toHaveValue(original);

    await save.click();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/reports\/new$/);
    await expect(page.getByRole('heading', { name: '生成详细报告', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '生成详细报告', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '修改并生成新一版报告', exact: true })).toHaveCount(0);

    await page.locator('#content-0').fill(`${original}\n新增一段修改。`);
    await expect(page.getByText('草稿已保存', { exact: true })).toHaveCount(0);
    await save.click();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();

    expect(attempts).toBe(3);
    expect(bodies[0]).toMatchObject({ course: 'language_literature', level: 'SL', assessmentType: 'paper1' });
    expect(bodies[0].essayId).toBeUndefined();
    expect(bodies[2].essayId).toBe(essayId);
    expect(reportRequests).toBe(0);
  } finally {
    await deleteStudent(student.id);
  }
});

test('HL 切到 SL 保存只提交第一篇，切回 HL 恢复第二篇输入', async ({ page }) => {
  const student = await openComposer(page);
  const secondResponse = {
    sourceText: '雨停之后，主人公沿着空荡的长街寻找已经搬迁的旧书店。',
    guidingQuestion: '作者如何通过空间描写表现人物的失落？',
    content: '作者以空荡长街和紧闭店门构成冷清空间，借主人公反复寻找旧书店的动作表现失落。',
  };
  const bodies: Array<Record<string, unknown>> = [];
  try {
    const firstResponse = {
      sourceText: await page.locator('#source-0').inputValue(),
      guidingQuestion: await page.locator('#question-0').inputValue(),
      content: await page.locator('#content-0').inputValue(),
    };
    await page.route('**/api/drafts', async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ essayId: crypto.randomUUID(), revisionId: crypto.randomUUID() }),
      });
    });

    await page.getByRole('radio', { name: 'HL', exact: true }).check();
    await page.locator('#source-1').fill(secondResponse.sourceText);
    await page.locator('#question-1').fill(secondResponse.guidingQuestion);
    await page.locator('#content-1').fill(secondResponse.content);

    await page.getByRole('radio', { name: 'SL', exact: true }).check();
    await expect(page.locator('#source-1')).toHaveCount(0);
    await expect(page.locator('#question-1')).toHaveCount(0);
    await expect(page.locator('#content-1')).toHaveCount(0);

    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ level: 'SL', assessmentType: 'paper1' });
    expect(bodies[0].responses).toEqual([firstResponse]);

    await page.getByRole('radio', { name: 'HL', exact: true }).check();
    await expect(page.locator('#source-1')).toHaveValue(secondResponse.sourceText);
    await expect(page.locator('#question-1')).toHaveValue(secondResponse.guidingQuestion);
    await expect(page.locator('#content-1')).toHaveValue(secondResponse.content);
  } finally {
    await deleteStudent(student.id);
  }
});

test('延迟保存时同步防连击，且评分按钮不可用', async ({ page }) => {
  const student = await openComposer(page);
  let requests = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    await page.route('**/api/drafts', async (route) => {
      requests += 1;
      await gate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ essayId: crypto.randomUUID(), revisionId: crypto.randomUUID() }),
      });
    });

    const save = page.getByRole('button', { name: '保存草稿', exact: true });
    const grade = page.getByRole('button', { name: '生成详细报告', exact: true });
    await save.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect(save).toBeDisabled();
    await expect(grade).toBeDisabled();
    expect(requests).toBe(1);
    release();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    expect(requests).toBe(1);
  } finally {
    release();
    await deleteStudent(student.id);
  }
});

test('保存期间继续编辑时，旧响应不将当前稿标记为已保存', async ({ page }) => {
  const student = await openComposer(page);
  const essayId = crypto.randomUUID();
  const bodies: Array<Record<string, unknown>> = [];
  let requests = 0;
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
  try {
    await page.route('**/api/drafts', async (route) => {
      requests += 1;
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      if (requests === 1) await firstResponse;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ essayId, revisionId: crypto.randomUUID() }),
      });
    });

    const save = page.getByRole('button', { name: '保存草稿', exact: true });
    const original = await page.locator('#content-0').inputValue();
    const edited = `${original}\n保存期间写入的版本 B。`;
    await save.click();
    await expect(save).toBeDisabled();
    await page.locator('#content-0').fill(edited);
    releaseFirst();

    await expect(save).toBeEnabled();
    await expect(page.getByText('草稿已保存', { exact: true })).toHaveCount(0);
    await save.click();
    await expect(page.getByText('草稿已保存', { exact: true })).toBeVisible();
    expect(requests).toBe(2);
    expect(bodies[0]).toMatchObject({ responses: [{ content: original }] });
    expect(bodies[1]).toMatchObject({ essayId, responses: [{ content: edited }] });
  } finally {
    releaseFirst();
    await deleteStudent(student.id);
  }
});

test('保存响应缺少任一 ID 时不显示成功', async ({ page }) => {
  const student = await openComposer(page);
  try {
    await page.route('**/api/drafts', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ essayId: crypto.randomUUID() }),
      });
    });
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByText('草稿已保存', { exact: true })).toHaveCount(0);
    await expect(page.locator('.composer .status-error')).toContainText('保存结果不完整，请重试');
  } finally {
    await deleteStudent(student.id);
  }
});
