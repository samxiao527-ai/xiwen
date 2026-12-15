import { expect, test } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport as publicSampleReport } from '@/lib/sample-report';
import { adminClient, bindReportCredit, createStudent, deleteStudent, grantReportCredits, login, sampleReport as seededSampleReport, seedReport } from './helpers';

const evidenceMarker = (code: string) => `标准 ${code} 评分证据`;
const evidenceLocator = (code: string, paragraph: number) => `定位原文：标准 ${code}，第 ${paragraph} 段`;

test('样例双栏支持证据与建议双向定位、取消和标签状态清理', async ({ page }) => {
  await page.goto('/sample-report');
  const workspace = page.locator('.report-workspace');
  await expect(workspace).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('样例 · Paper 1 文本分析');
  await expect(page.getByRole('heading', { name: '14 / 20' })).toBeVisible();
  await expect(page.locator('[data-source-text]')).not.toHaveAttribute('open', '');
  await expect(page.getByRole('link', { name: '按建议修改' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '登录后批改我的作文' })).toBeVisible();

  await page.getByRole('button', { name: evidenceMarker('B'), exact: true }).click();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  const evidenceCard = page.locator('[data-feedback-anchor="evidence:0:B:1"]');
  await expect(evidenceCard).toHaveAttribute('data-selected', 'true');
  await expect(evidenceCard).toBeFocused();
  await expect(evidenceCard).toContainText('作者用了大量水的意象，还有今昔对比。');

  await page.getByRole('button', { name: evidenceMarker('B'), exact: true }).click();
  await expect(evidenceCard).toHaveAttribute('data-selected', 'false');
  await page.getByRole('button', { name: evidenceLocator('B', 3), exact: true }).click();
  const exactMatch = page.locator('mark[data-origin-anchor="evidence:0:B:1"]');
  await expect(exactMatch).toHaveText('作者用了大量水的意象，还有今昔对比。');
  await expect(exactMatch).toBeFocused();
  await page.getByRole('button', { name: evidenceLocator('B', 3), exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor]')).toHaveCount(0);

  await page.getByRole('button', { name: '修改建议 1', exact: true }).click();
  await expect(page.getByRole('tab', { name: '修改建议 3' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-feedback-anchor="suggestion:0:0"]')).toHaveAttribute('data-selected', 'true');
  await page.getByRole('tab', { name: '总评' }).click();
  await expect(page.locator('[data-feedback-anchor][data-selected="true"]')).toHaveCount(0);
  await expect(page.locator('mark[data-origin-anchor]')).toHaveCount(0);
});

test('标签键盘操作与引用抽屉焦点返回可用', async ({ page }) => {
  await page.goto('/sample-report');
  const overview = page.getByRole('tab', { name: '总评' });
  await overview.focus();
  await page.keyboard.press('ArrowRight');
  const annotations = page.getByRole('tab', { name: '段落批注 4' });
  await expect(annotations).toBeFocused();
  await expect(annotations).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: '修改建议 3' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(overview).toHaveAttribute('aria-selected', 'true');

  await annotations.click();
  const citation = page.getByRole('button', { name: /出处：《官方评分标准 · Paper 1 标准 A》/ });
  await citation.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '关闭出处' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(citation).toBeFocused();
});

test('打印样例包含完整原文、评分、建议与出处且不受屏幕标签影响', async ({ page }) => {
  await page.goto('/sample-report');
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  await page.emulateMedia({ media: 'print' });

  const printed = page.locator('.report-workspace__print');
  await expect(printed).toBeVisible();
  await expect(page.locator('.report-workspace__screen')).toBeHidden();
  await expect(printed.locator('.report-print__essay')).toHaveCount(1);
  await expect(printed.locator('.report-print__paragraph')).toHaveCount(5);
  await expect(printed.locator('.report-print__criterion')).toHaveCount(4);
  await expect(printed.locator('.report-print__suggestion')).toHaveCount(3);
  await expect(printed.getByRole('heading', { name: '总评' })).toBeVisible();
  await expect(printed.getByRole('button', { name: /出处：《官方评分标准 · Paper 1 标准 A》/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toBeHidden();
  await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
  await expect(page.getByRole('button', { name: '定位原文' })).toHaveCount(0);

  const pdf = await page.pdf({ format: 'A4' });
  expect(pdf.length).toBeGreaterThan(10_000);
});

test('移动端定位自动切换视图并保留标签、滚动位置与 44px 目标', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sample-report');
  const essay = page.locator('.report-workspace__essay-panel');
  const feedback = page.locator('.report-workspace__feedback-panel');
  await expect(feedback).toBeVisible();
  await expect(essay).toBeHidden();

  await page.getByRole('tab', { name: '段落批注 4' }).click();
  await page.getByRole('button', { name: '下一条', exact: true }).click();
  await page.getByRole('button', { name: evidenceLocator('B', 3), exact: true }).click();
  await expect(essay).toBeVisible();
  await expect(feedback).toBeHidden();
  await expect(page.locator('mark[data-origin-anchor="evidence:0:B:1"]')).toBeVisible();

  await page.getByRole('button', { name: evidenceMarker('A'), exact: true }).click();
  await expect(feedback).toBeVisible();
  await expect(essay).toBeHidden();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  const scroller = page.locator('.report-workspace__feedback-scroll');
  await scroller.evaluate((element) => {
    element.scrollTop = Math.min(140, element.scrollHeight - element.clientHeight);
  });
  const previousScroll = await scroller.evaluate((element) => element.scrollTop);

  await page.getByRole('button', { name: '原文', exact: true }).click();
  await page.getByRole('button', { name: '反馈', exact: true }).click();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(previousScroll);

  const targetSizes = await page.locator('.report-workspace__mobile-view button, .report-workspace__tabs button, .report-workspace__actions .button').evaluateAll((elements) => (
    elements.map((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))
  ));
  for (const size of targetSizes) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});


function hlFixture(userId: string): { input: GradingInput; report: GradingReport } {
  if (sampleGradingInput.assessmentType !== 'paper1') throw new Error('样例类型错误');
  const firstInput = sampleGradingInput.responses[0];
  const firstBreak = firstInput.content.indexOf('\n\n');
  const secondContent = `第二篇应答从不同角度开篇，先界定归乡经验中的空间与心理距离。${firstInput.content.slice(firstBreak)}`;
  const input: GradingInput = {
    course: 'language_literature', level: 'HL', assessmentType: 'paper1',
    responses: [firstInput, { ...firstInput, guidingQuestion: '第二篇引导题如何分析叙述视角？', content: secondContent }],
  };
  const firstResponse = publicSampleReport.responses[0];
  const report: GradingReport = {
    ...publicSampleReport,
    userId,
    level: 'HL',
    totalScore: 30,
    maxScore: 40,
    responses: [firstResponse, { ...firstResponse, responseIndex: 1, score: 16 }],
    suggestions: [
      { responseIndex: 1, paragraph: 1, problem: '第二篇首要问题', action: '第二篇首要改法' },
      { responseIndex: 0, paragraph: 3, problem: '第一篇首要问题', action: '第一篇首要改法' },
    ],
  };
  return { input, report };
}

test('Paper 1 HL 两侧同步应答、清理选中并完整打印全部应答', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    await grantReportCredits(student.id, 1);
    const { input, report } = hlFixture(student.id);
    const admin = adminClient();
    const { data: essay, error: essayError } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'HL', assessment_type: 'paper1', title: 'HL 双应答工作区',
    }).select().single();
    expect(essayError).toBeNull();
    const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: student.id, revision_number: 1, input,
    }).select().single();
    expect(revisionError).toBeNull();
    const { data: seeded, error: reportError } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: 30, max_score: 40,
      guide_version: 'language-literature-2021', report, model: 'fixture',
    }).select().single();
    expect(reportError).toBeNull();
    await bindReportCredit(student.id, seeded!.id);

    await page.goto(`/reports/${seeded!.id}`);
    await expect(page.getByRole('heading', { name: '30 / 40' })).toBeVisible();
    await expect(page.locator('.report-workspace__response-score')).toHaveText('当前应答 1：14 / 20');
    await expect(page.getByText('下一步：优先修改应答 1 第 3 段')).toBeVisible();
    await expect(page.getByRole('button', { name: '修改建议 1', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '修改这篇作文' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '按建议修改' })).toHaveAttribute('href', `/reports/new?revise=${revision!.id}`);

    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await page.getByRole('button', { name: evidenceMarker('B'), exact: true }).click();
    await expect(page.locator('[data-feedback-anchor="evidence:0:B:1"]')).toHaveAttribute('data-selected', 'true');
    const feedbackScroller = page.locator('.report-workspace__feedback-scroll');
    await feedbackScroller.evaluate((element) => { element.scrollTop = 100; });
    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-feedback-anchor][data-selected="true"]')).toHaveCount(0);
    await expect(page.locator('[data-feedback-anchor="evidence:1:B:1"]')).toBeVisible();
    expect(await feedbackScroller.evaluate((element) => element.scrollTop)).toBe(0);
    expect(await page.locator('.report-workspace__essay-scroll').evaluate((element) => element.scrollTop)).toBe(0);
    await expect(page.locator('.report-workspace__essay-panel')).toContainText('第二篇应答从不同角度开篇');

    await page.getByRole('tab', { name: '修改建议 1' }).click();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('第二篇首要问题');
    await expect(page.locator('.report-workspace__tab-panel')).not.toContainText('第一篇首要问题');
    await expect(page.getByText('下一步：优先修改应答 2 第 1 段')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: '应答 1', exact: true }).click();
    await page.getByRole('button', { name: '原文', exact: true }).click();
    const essayScroller = page.locator('.report-workspace__essay-scroll');
    await essayScroller.evaluate((element) => { element.scrollTop = 220; });
    expect(await essayScroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await page.getByRole('button', { name: '反馈', exact: true }).click();
    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await page.getByRole('button', { name: '原文', exact: true }).click();
    expect(await essayScroller.evaluate((element) => element.scrollTop)).toBe(0);

    await page.getByRole('button', { name: '反馈', exact: true }).click();
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await feedbackScroller.evaluate((element) => { element.scrollTop = 140; });
    await page.getByRole('button', { name: '原文', exact: true }).click();
    await page.getByRole('button', { name: '应答 1', exact: true }).click();
    await page.getByRole('button', { name: '反馈', exact: true }).click();
    expect(await feedbackScroller.evaluate((element) => element.scrollTop)).toBe(0);

    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__essay')).toHaveCount(2);
    await expect(printed.locator('.report-print__response')).toHaveCount(2);
    await expect(printed.locator('.report-print__criterion')).toHaveCount(8);
    await expect(printed.locator('.report-print__suggestion')).toHaveCount(2);
    await expect(page.locator('.report-workspace__screen')).toBeHidden();
  } finally {
    await deleteStudent(student.id);
  }
});

test('旧输入校验失败时保留完整反馈但不生成正文标记或定位按钮', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const { error } = await adminClient().from('essay_revisions').update({ input: { content: '旧版正文，没有标准字段。' } }).eq('id', fixture.revisionId);
    expect(error).toBeNull();
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.getByRole('heading', { name: '原文暂不可用' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await expect(page.locator('[data-feedback-anchor]')).toHaveCount(4);
    await expect(page.locator('.report-workspace__marker')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /定位原文：/ })).toHaveCount(0);
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('两部作品的叙述者都选择沉默');
  } finally {
    await deleteStudent(student.id);
  }
});


test('原句失配时只高亮并聚焦对应段落', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    await page.goto(`/reports/${fixture.reportId}`);
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await page.getByRole('button', { name: evidenceLocator('C', 1), exact: true }).click();

    const paragraph = page.locator('[data-origin-paragraph="1"][data-origin-anchor="evidence:0:C:2"]');
    await expect(paragraph).toHaveAttribute('data-selected', 'true');
    await expect(paragraph).toBeFocused();
    await expect(page.locator('mark[data-origin-anchor]')).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});

test('没有建议时显示真实空状态并隐藏下一步', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const report = { ...seededSampleReport(student.id), suggestions: [] };
    const { error } = await adminClient().from('reports').update({ report }).eq('id', fixture.reportId);
    expect(error).toBeNull();
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.getByRole('link', { name: '按建议修改' })).toHaveCount(0);
    await expect(page.locator('.report-workspace__next')).toHaveCount(0);
    await page.getByRole('tab', { name: '修改建议 0' }).click();
    await expect(page.getByRole('heading', { name: '暂无修改建议' })).toBeVisible();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('当前应答没有修改建议');
  } finally {
    await deleteStudent(student.id);
  }
});
