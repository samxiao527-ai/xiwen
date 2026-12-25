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
    // Paper 2 无「定位原文」按钮；定位学生稿按钮 ≥44×44。
    await expect(page.getByRole('button', { name: /^定位原文：/ })).toHaveCount(0);
    const locate = page.getByRole('button', { name: '定位学生稿：批注 1，第 1 段', exact: true });
    const locateBox = await locate.boundingBox();
    expect(locateBox!.width).toBeGreaterThanOrEqual(44);
    expect(locateBox!.height).toBeGreaterThanOrEqual(44);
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

test('移动端批注聚合区与定位按钮满足 44px 且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample-report');

  // 定位按钮 ≥44×44。
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  const locateSizes = await page.locator('.report-workspace__locate').evaluateAll((els) => (
    els.map((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))
  ));
  expect(locateSizes.length).toBeGreaterThan(0);
  for (const size of locateSizes) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  // 聚合区渲染完整，条目行 ≥44px 命中高度，聚合区不产生横向溢出。
  await page.getByRole('button', { name: '原文', exact: true }).click();
  const summary = page.locator('.report-workspace__marker-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toHaveAttribute('aria-label', '本段 4 条批注聚合到段尾');
  await expect(summary.locator('.report-workspace__marker-summary-item')).toHaveCount(4);
  const itemSizes = await summary.locator('.report-workspace__marker-summary-item').evaluateAll((els) => (
    els.map((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))
  ));
  for (const size of itemSizes) {
    expect(size.height).toBeGreaterThanOrEqual(44);
  }
  const bounds = await summary.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});
