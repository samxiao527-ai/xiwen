import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, seedReport } from './helpers';

test('移动端报告：带批注的文章与完整详报直接可读，批注从底部弹出，打印不溢出', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const { error: inputError } = await adminClient().from('essay_revisions').update({
      input: {
        course: 'language_literature', level: 'SL', assessmentType: 'paper2',
        question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'],
        content: '本文从叙述视角与意象两方面比较。\n\n两部作品的叙述者都选择沉默。\n\n第一人称限制使读者更接近人物。\n\n这一选择强化了人物的无力感。',
      },
    }).eq('id', fixture.revisionId);
    expect(inputError).toBeNull();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.locator('.report-workspace__essay-card')).toHaveCount(1);
    await expect(page.locator('.report-workspace__essay-card .report-workspace__annotation-marker')).toHaveCount(4);
    const detail = page.locator('.report-workspace__detail');
    await expect(detail.locator('.report-workspace__total-score')).toContainText('24');
    await expect(detail.locator('.report-workspace__criterion-card')).toHaveCount(4);
    await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(1);
    await expect(page.getByText('第 1 稿', { exact: true })).toBeVisible();
    await expect(page.getByText('第 2 稿')).toBeVisible();
    await expect(page.getByText('+3')).toBeVisible();

    // 没有旧版定位按钮、行内胶囊、出处或页签。
    await expect(page.getByRole('button', { name: /^(定位原文|定位学生稿)：/ })).toHaveCount(0);
    await expect(page.locator('.report-workspace .citation-links')).toHaveCount(0);
    await expect(page.locator('.report-workspace__tabs')).toHaveCount(0);

    const marker = page.locator('[data-annotation-marker="annotation:0:derived:A:0"]');
    await marker.click();
    const panel = page.locator('.report-workspace__annotation-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('position', 'fixed');
    await expect(panel).toContainText('亮点');
    await expect(panel).toContainText('评分标准 A · 理解、了解与诠释 · 8 / 10');
    await expect(panel).toContainText('好在哪');
    await expect(panel).toContainText('如何保持');
    await expect(page.locator('.report-workspace__annotation-backdrop')).toBeVisible();
    await panel.getByRole('button', { name: '关闭批注', exact: true }).click();
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('navigation', { name: '产品导航' })).toBeHidden();
    await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__annotation')).toHaveCount(4);
    await expect(printed.getByText('提升方向：')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  } finally {
    await deleteStudent(student.id);
  }
});

test('移动端被分析原文默认收起、可展开，点击批注打开底部抽屉且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample-report');

  const details = page.locator('details.report-workspace__source-panel');
  expect(await details.evaluate((element) => element.hasAttribute('open'))).toBe(false);
  await expect(details.locator('.report-workspace__source-scroll')).toBeHidden();
  const summaryBox = await details.locator('summary').boundingBox();
  expect(summaryBox!.height).toBeGreaterThanOrEqual(44);

  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
  await expect(details.locator('.report-workspace__source-scroll')).toBeVisible();
  await expect(details).toContainText('多年后，叙述者重返江边旧居。');
  await details.locator('summary').click();
  expect(await details.evaluate((element) => element.hasAttribute('open'))).toBe(false);

  // 文章在上、详报在下，只有一份文章。
  const essay = page.locator('.report-workspace__essay-card');
  const detail = page.locator('.report-workspace__detail');
  await expect(essay).toHaveCount(1);
  const essayBox = await essay.boundingBox();
  const detailBox = await detail.boundingBox();
  expect(detailBox!.y).toBeGreaterThanOrEqual(essayBox!.y + essayBox!.height);

  // 批注标记命中区高度 ≥44px（视觉胶囊 21px + ::before 扩展）。
  const marker = page.locator('[data-annotation-marker="annotation:0:3"]');
  const hitHeight = await marker.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const inset = window.getComputedStyle(element, '::before').inset.split(/\s+/).map((value) => parseFloat(value) || 0);
    return rect.height - inset[0] - (inset[2] ?? inset[0]);
  });
  expect(hitHeight).toBeGreaterThanOrEqual(44);
  await marker.click();
  const panel = page.locator('.report-workspace__annotation-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('position', 'fixed');
  await expect(panel.getByRole('heading', { name: '只罗列手法，没有分析效果', exact: true })).toBeVisible();
  await expect(page.locator('.report-workspace__annotation-backdrop')).toBeVisible();
  const panelBox = await panel.boundingBox();
  expect(panelBox!.width).toBeGreaterThanOrEqual(389);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(846);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

  await page.locator('.report-workspace__annotation-backdrop').click({ position: { x: 10, y: 10 } });
  await expect(panel).toHaveCount(0);
});
