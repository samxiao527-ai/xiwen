import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedReport } from './helpers';

test('报告出处、修改轨迹和移动端打印布局完整', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    await expect(page.getByText('第 1 稿', { exact: true })).toBeVisible();
    await expect(page.getByText('第 2 稿')).toBeVisible();
    await expect(page.getByText('+3')).toBeVisible();
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await page.getByRole('button', { name: '下一条', exact: true }).click();
    await page.getByRole('button', { name: /出处：《官方评分标准 · 试卷二·标准 A》第 58/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('对论题的应答表明对作品有良好的了解和理解')).toBeVisible();
    await page.getByRole('button', { name: '关闭出处' }).click();

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('navigation', { name: '产品导航' })).toBeHidden();
    await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(hasOverflow).toBe(false);
  } finally {
    await deleteStudent(student.id);
  }
});
