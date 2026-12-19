import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login } from './helpers';

test('相同作文仅对任务取消更换幂等键，其他冲突重试仍复用', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    await page.goto('/reports/new');
    await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
    await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
    await page.locator('#content-0').fill('作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。');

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
