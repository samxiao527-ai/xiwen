import { expect, test } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport as publicSampleReport } from '@/lib/sample-report';
import { adminClient, createStudent, deleteStudent, grantPilotAccess, login, sampleReport as seededSampleReport, seedReport } from './helpers';

const evidenceDisplayIndexes = { A: 1, B: 2, D: 3, C: 4 } as const;
const evidenceMarker = (code: keyof typeof evidenceDisplayIndexes) => `批注 ${evidenceDisplayIndexes[code]} 评分证据`;
const sourceEvidenceMarker = (code: keyof typeof evidenceDisplayIndexes) => `被分析原文：${evidenceMarker(code)}`;
const evidenceLocator = (code: keyof typeof evidenceDisplayIndexes, paragraph: number) => `定位原文：批注 ${evidenceDisplayIndexes[code]}，第 ${paragraph} 段`;
const essayEvidenceLocator = (code: keyof typeof evidenceDisplayIndexes, paragraph: number) => `定位学生稿：批注 ${evidenceDisplayIndexes[code]}，第 ${paragraph} 段`;
const sourceEvidenceLocator = evidenceLocator;

test('样例三联支持标准与建议双证据定位、取消和标签状态清理', async ({ page }) => {
  await page.goto('/sample-report');
  const workspace = page.locator('.report-workspace');
  const source = page.locator('.report-workspace__source-panel');
  const essay = page.locator('.report-workspace__essay-panel');
  const feedback = page.locator('.report-workspace__feedback-panel');
  await expect(workspace).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('样例 · Paper 1 文本分析');
  await expect(page.getByRole('heading', { name: '14 / 20' })).toBeVisible();
  await expect(source).toBeVisible();
  await expect(essay).toBeVisible();
  await expect(feedback).toBeVisible();
  await expect(source).toContainText('多年后，叙述者重返江边旧居。');
  await expect(page.locator('[data-source-text]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '按建议修改' })).toHaveCount(0);
  const banner = page.locator('.sample-banner');
  await expect(banner).toContainText('这是一份样例报告，作文为虚构');
  await expect(banner).toContainText('详细批改目前面向机构试点账号开放');
  await expect(banner.getByRole('link')).toHaveCount(0);
  const sampleActions = page.locator('.report-workspace__actions');
  await expect(sampleActions.getByRole('link')).toHaveCount(1);
  await expect(sampleActions.getByRole('link', { name: '登录后继续使用', exact: true })).toHaveAttribute('href', '/login');
  await expect(sampleActions.getByRole('button', { name: '导出 PDF', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '免费答疑', exact: true })).toHaveCount(0);
  await expect(page.locator('.report-workspace__source-panel .report-workspace__marker-summary-evidence')).toHaveCount(0);

  await page.getByRole('button', { name: evidenceMarker('B'), exact: true }).click();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  const evidenceCard = page.locator('[data-feedback-anchor="evidence:0:B:1"]');
  await expect(evidenceCard).toHaveAttribute('data-selected', 'true');
  await expect(evidenceCard).toBeFocused();
  await expect(evidenceCard).toContainText('作者用了大量水的意象，还有今昔对比。');
  await expect(evidenceCard).toContainText('褪色的门牌、改道的河流与记忆中的街道彼此错位');

  await page.getByRole('button', { name: evidenceMarker('B'), exact: true }).click();
  await expect(evidenceCard).toHaveAttribute('data-selected', 'false');
  await page.getByRole('button', { name: essayEvidenceLocator('B', 3), exact: true }).click();
  const exactMatch = page.locator('mark[data-origin-anchor="evidence:0:B:1"]');
  await expect(exactMatch).toHaveText('作者用了大量水的意象，还有今昔对比。');
  await expect(exactMatch).toBeFocused();
  await page.getByRole('button', { name: essayEvidenceLocator('B', 3), exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor]')).toHaveCount(0);

  await page.getByRole('button', { name: sourceEvidenceLocator('B', 1), exact: true }).click();
  const sourceMatch = page.locator('mark[data-source-anchor="evidence:0:B:1"]');
  await expect(sourceMatch).toHaveText('褪色的门牌、改道的河流');
  await expect(sourceMatch).toBeFocused();
  await expect.poll(async () => (
    await source.locator('.report-workspace__exact-highlight').allTextContents()
  ).join('')).toBe('褪色的门牌、改道的河流与记忆中的街道彼此错位');
  await expect(page.getByRole('button', { name: sourceEvidenceMarker('D'), exact: true })).toBeVisible();
  await expect(exactMatch).toHaveText('作者用了大量水的意象，还有今昔对比。');
  await page.getByRole('button', { name: sourceEvidenceLocator('B', 1), exact: true }).click();
  await expect(page.locator('mark[data-source-anchor]')).toHaveCount(0);
  await expect(source.locator('.report-workspace__exact-highlight')).toHaveCount(0);

  await page.getByRole('button', { name: '建议 1', exact: true }).click();
  await expect(page.getByRole('tab', { name: '修改建议 3' })).toHaveAttribute('aria-selected', 'true');
  const suggestionCard = page.locator('[data-feedback-anchor="suggestion:0:0"]');
  await expect(suggestionCard).toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: '定位原文：建议 1，第 1 段', exact: true }).click();
  await expect(page.locator('mark[data-source-anchor="suggestion:0:0"]')).toHaveText('改道的河流');
  await page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor="suggestion:0:0"]')).toHaveText('作者用了大量水的意象，还有今昔对比。');
  await page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor], mark[data-source-anchor]')).toHaveCount(0);

  await page.getByRole('tab', { name: '总评' }).click();
  await expect(page.locator('[data-feedback-anchor][data-selected="true"]')).toHaveCount(0);
  await expect(page.locator('mark[data-origin-anchor], mark[data-source-anchor]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: sourceEvidenceMarker('A'), exact: true })).toBeVisible();
});

test('选中锚点后手动翻页不跳回且新锚点仍自动定位分页', async ({ page }) => {
  await page.goto('/sample-report');
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  const pageCount = page.locator('.report-workspace__pagination-count');

  await page.getByRole('button', { name: evidenceMarker('A'), exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="evidence:0:A:0"]')).toHaveAttribute('data-selected', 'true');
  await expect(pageCount).toHaveText('1 / 4');
  await page.getByRole('button', { name: '下一条', exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="evidence:0:B:1"]')).toBeVisible();
  await expect(pageCount).toHaveText('2 / 4');

  await page.getByRole('button', { name: evidenceMarker('D'), exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="evidence:0:D:3"]')).toHaveAttribute('data-selected', 'true');
  await expect(pageCount).toHaveText('3 / 4');

  await page.getByRole('button', { name: '建议 1', exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="suggestion:0:0"]')).toHaveAttribute('data-selected', 'true');
  await expect(pageCount).toHaveText('1 / 3');
  await page.getByRole('button', { name: '下一条', exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="suggestion:0:1"]')).toBeVisible();
  await expect(pageCount).toHaveText('2 / 3');

  await page.getByRole('button', { name: '建议 3', exact: true }).click();
  await expect(page.locator('[data-feedback-anchor="suggestion:0:2"]')).toHaveAttribute('data-selected', 'true');
  await expect(pageCount).toHaveText('3 / 3');
});

test('手动分页用键盘移动批注焦点并宣告计数', async ({ page }) => {
  await page.goto('/sample-report');
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  const count = page.locator('.report-workspace__pagination-count');
  const next = page.getByRole('button', { name: '下一条', exact: true });

  await next.focus();
  await page.keyboard.press('Enter');
  const secondCard = page.locator('[data-feedback-anchor="evidence:0:B:1"]');
  await expect(count).toHaveText('2 / 4');
  await expect(secondCard).toBeFocused();
  await expect(count).toHaveAttribute('aria-live', 'polite');
  await expect(count).toHaveAttribute('aria-atomic', 'true');

  const previous = page.getByRole('button', { name: '上一条', exact: true });
  await previous.focus();
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('1 / 4');
  await expect(page.locator('[data-feedback-anchor="evidence:0:A:0"]')).toBeFocused();
});

test('手动分页将修改建议焦点移到新卡片', async ({ page }) => {
  await page.goto('/sample-report');
  await page.getByRole('tab', { name: '修改建议 3' }).click();
  const count = page.locator('.report-workspace__pagination-count');
  const next = page.getByRole('button', { name: '下一条', exact: true });

  await next.focus();
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2 / 3');
  await expect(page.locator('[data-feedback-anchor="suggestion:0:1"]')).toBeFocused();
  await expect(count).toHaveAttribute('aria-live', 'polite');
  await expect(count).toHaveAttribute('aria-atomic', 'true');
});

test('手动分页在移动端将新卡片开头定位到顶栏下方', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sample-report');
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  const next = page.getByRole('button', { name: '下一条', exact: true });
  await next.scrollIntoViewIfNeeded();
  await next.focus();
  await page.keyboard.press('Enter');

  const secondCard = page.locator('[data-feedback-anchor="evidence:0:B:1"]');
  await expect(page.locator('.report-workspace__pagination-count')).toHaveText('2 / 4');
  await expect(secondCard).toBeFocused();
  await expect.poll(() => secondCard.evaluate((card) => {
    const header = document.querySelector('.site-header');
    if (!header) return false;
    const cardBox = card.getBoundingClientRect();
    const headerBox = header.getBoundingClientRect();
    return cardBox.y >= headerBox.y + headerBox.height && cardBox.y < window.innerHeight;
  })).toBe(true);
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
  await expect(printed.locator('.report-print__source')).toHaveCount(1);
  await expect(printed.locator('.report-print__source-paragraph')).toHaveCount(1);
  await expect(printed.locator('.report-print__essay')).toHaveCount(1);
  await expect(printed.locator('.report-print__paragraph')).toHaveCount(5);
  await expect(printed.locator('.report-print__criterion')).toHaveCount(4);
  await expect(printed.locator('.report-print__criterion .report-print__evidence')).toHaveCount(8);
  await expect(printed.locator('.report-print__suggestion')).toHaveCount(3);
  await expect(printed.locator('.report-print__suggestion .report-print__evidence')).toHaveCount(6);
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
  const source = page.locator('.report-workspace__source-panel');
  const essay = page.locator('.report-workspace__essay-panel');
  const feedback = page.locator('.report-workspace__feedback-panel');
  await expect(feedback).toBeVisible();
  await expect(source).toBeHidden();
  await expect(essay).toBeHidden();

  await page.getByRole('tab', { name: '段落批注 4' }).click();
  await page.getByRole('button', { name: '下一条', exact: true }).click();
  await page.getByRole('button', { name: essayEvidenceLocator('B', 3), exact: true }).click();
  await expect(essay).toBeVisible();
  await expect(source).toBeHidden();
  await expect(feedback).toBeHidden();
  await expect(page.locator('mark[data-origin-anchor="evidence:0:B:1"]')).toBeFocused();

  await page.getByRole('button', { name: evidenceMarker('A'), exact: true }).click();
  await expect(feedback).toBeVisible();
  await expect(source).toBeHidden();
  await expect(essay).toBeHidden();
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: sourceEvidenceLocator('A', 1), exact: true }).click();
  await expect(source).toBeVisible();
  await expect(essay).toBeHidden();
  await expect(feedback).toBeHidden();
  await expect(page.locator('mark[data-source-anchor="evidence:0:A:0"]')).toBeFocused();
  await page.getByRole('button', { name: '反馈', exact: true }).click();
  await page.getByRole('button', { name: sourceEvidenceLocator('A', 1), exact: true }).click();
  await expect(page.locator('mark[data-source-anchor], mark[data-origin-anchor]')).toHaveCount(0);

  const scroller = page.locator('.report-workspace__feedback-scroll');
  await scroller.evaluate((element) => {
    element.scrollTop = Math.min(140, element.scrollHeight - element.clientHeight);
  });
  const previousScroll = await scroller.evaluate((element) => element.scrollTop);

  await page.getByRole('button', { name: '学生稿', exact: true }).click();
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
  const secondSource = '第二篇原文写潮声穿过空屋，叙述者在旧阶前停下，远处渡船没有返航。';
  const input: GradingInput = {
    course: 'language_literature', level: 'HL', assessmentType: 'paper1',
    responses: [firstInput, { ...firstInput, sourceText: secondSource, guidingQuestion: '第二篇引导题如何分析叙述视角？', content: secondContent }],
  };
  const firstResponse = publicSampleReport.responses[0];
  const secondResponse = {
    ...firstResponse,
    responseIndex: 1,
    score: 16,
    criteria: firstResponse.criteria.map((criterion, index) => ({
      ...criterion,
      sourceEvidence: { paragraph: 1, excerpt: ['潮声穿过空屋', '旧阶前停下', '远处渡船', '没有返航'][index] },
    })),
  };
  const report: GradingReport = {
    ...publicSampleReport,
    userId,
    level: 'HL',
    totalScore: 30,
    maxScore: 40,
    responses: [firstResponse, secondResponse],
    suggestions: [
      {
        responseIndex: 1, paragraph: 1, problem: '第二篇首要问题', action: '第二篇首要改法',
        sourceEvidence: { paragraph: 1, excerpt: '潮声穿过空屋' },
        essayEvidence: { paragraph: 1, excerpt: '第二篇应答从不同角度开篇' },
      },
      {
        responseIndex: 0, paragraph: 3, problem: '第一篇首要问题', action: '第一篇首要改法',
        sourceEvidence: { paragraph: 1, excerpt: '改道的河流' },
        essayEvidence: { paragraph: 3, excerpt: '作者用了大量水的意象，还有今昔对比。' },
      },
    ],
  };
  return { input, report };
}

test('Paper 1 HL 三联同步应答、隔离证据、清理选中并完整打印全部应答', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    await grantPilotAccess(student.id);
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

    await page.goto(`/reports/${seeded!.id}`);
    await expect(page.getByRole('heading', { name: '30 / 40' })).toBeVisible();
    await expect(page.locator('.report-workspace__response-score')).toHaveText('当前应答 1：14 / 20');
    await expect(page.getByText('下一步：优先修改应答 1 第 3 段')).toBeVisible();
    await expect(page.getByRole('button', { name: '建议 1', exact: true })).toBeVisible();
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
    expect(await feedbackScroller.evaluate((element) => element.scrollTop)).toBe(0);
    expect(await page.locator('.report-workspace__source-scroll').evaluate((element) => element.scrollTop)).toBe(0);
    expect(await page.locator('.report-workspace__essay-scroll').evaluate((element) => element.scrollTop)).toBe(0);
    await page.getByRole('button', { name: '下一条', exact: true }).click();
    await expect(page.locator('[data-feedback-anchor="evidence:1:B:1"]')).toBeVisible();
    await expect(page.locator('.report-workspace__source-panel')).toContainText('潮声穿过空屋');
    await expect(page.locator('.report-workspace__source-panel')).not.toContainText('多年后，叙述者重返江边旧居');
    await expect(page.locator('.report-workspace__essay-panel')).toContainText('第二篇应答从不同角度开篇');
    await page.getByRole('button', { name: sourceEvidenceLocator('B', 1), exact: true }).click();
    await expect(page.locator('mark[data-source-anchor="evidence:1:B:1"]')).toHaveText('旧阶前停下');
    await expect(page.locator('[data-source-anchor="evidence:0:B:1"]')).toHaveCount(0);

    await page.getByRole('tab', { name: '修改建议 1' }).click();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('第二篇首要问题');
    await expect(page.locator('.report-workspace__tab-panel')).not.toContainText('第一篇首要问题');
    await expect(page.getByText('下一步：优先修改应答 2 第 1 段')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: '应答 1', exact: true }).click();
    await page.getByRole('button', { name: '学生稿', exact: true }).click();
    const essayScroller = page.locator('.report-workspace__essay-scroll');
    await essayScroller.evaluate((element) => { element.scrollTop = 220; });
    await expect(essayScroller).toHaveCSS('overflow-y', 'visible');
    expect(await essayScroller.evaluate((element) => element.scrollTop)).toBe(0);
    await page.getByRole('button', { name: '反馈', exact: true }).click();
    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await page.getByRole('button', { name: '学生稿', exact: true }).click();
    expect(await essayScroller.evaluate((element) => element.scrollTop)).toBe(0);

    await page.getByRole('button', { name: '反馈', exact: true }).click();
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await feedbackScroller.evaluate((element) => { element.scrollTop = 140; });
    await page.getByRole('button', { name: '原文', exact: true }).click();
    await expect(page.locator('.report-workspace__source-panel')).toBeVisible();
    await page.getByRole('button', { name: '应答 1', exact: true }).click();
    await page.getByRole('button', { name: '反馈', exact: true }).click();
    expect(await feedbackScroller.evaluate((element) => element.scrollTop)).toBe(0);

    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__source')).toHaveCount(2);
    await expect(printed.locator('.report-print__source-paragraph')).toHaveCount(2);
    await expect(printed.locator('.report-print__essay')).toHaveCount(2);
    await expect(printed.locator('.report-print__response')).toHaveCount(2);
    await expect(printed.locator('.report-print__criterion')).toHaveCount(8);
    await expect(printed.locator('.report-print__criterion .report-print__evidence')).toHaveCount(16);
    await expect(printed.locator('.report-print__suggestion')).toHaveCount(2);
    await expect(printed.locator('.report-print__suggestion .report-print__evidence')).toHaveCount(4);
    await expect(page.locator('.report-workspace__screen')).toBeHidden();
  } finally {
    await deleteStudent(student.id);
  }
});

test('Paper 1 旧报告缺原文引证时保留学生稿定位、全部建议与打印降级说明', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    await grantPilotAccess(student.id);
    const { input, report } = hlFixture(student.id);
    input.level = 'SL';
    input.responses = [input.responses[0]];
    report.level = 'SL';
    report.totalScore = 14;
    report.maxScore = 20;
    report.responses = [report.responses[0]];
    report.suggestions = report.suggestions.filter((suggestion) => suggestion.responseIndex === 0);
    for (const criterion of report.responses[0].criteria) delete criterion.sourceEvidence;
    for (const suggestion of report.suggestions) {
      delete suggestion.sourceEvidence;
      delete suggestion.essayEvidence;
    }

    const admin = adminClient();
    const { data: essay, error: essayError } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: 'Paper 1 旧报告降级',
    }).select().single();
    expect(essayError).toBeNull();
    const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: student.id, revision_number: 1, input,
    }).select().single();
    expect(revisionError).toBeNull();
    const { data: seeded, error: reportError } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: 14, max_score: 20,
      guide_version: 'language-literature-2021', report, model: 'fixture',
    }).select().single();
    expect(reportError).toBeNull();

    await page.goto(`/reports/${seeded!.id}`);
    await expect(page.locator('.report-workspace__source-panel')).toContainText('多年后，叙述者重返江边旧居');
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('旧报告未保存原文引证');
    await expect(page.getByRole('button', { name: /^定位原文：/ })).toHaveCount(0);
    await page.getByRole('button', { name: essayEvidenceLocator('A', 2), exact: true }).click();
    await expect(page.locator('mark[data-origin-anchor="evidence:0:A:0"]')).toBeFocused();
    await page.getByRole('tab', { name: '修改建议 1' }).click();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('旧报告未保存原文引证');
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('第一篇首要改法');
    await expect(page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true })).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__criterion')).toHaveCount(4);
    await expect(printed.locator('.report-print__suggestion')).toHaveCount(1);
    await expect(printed.locator('.report-print__evidence').filter({ hasText: '旧报告未保存原文引证' })).toHaveCount(5);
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
    const criteria = seededSampleReport(student.id).responses[0].criteria;
    for (const [index, code] of (['C', 'A', 'B', 'D'] as const).entries()) {
      const criterion = criteria.find((item) => item.criterion === code)!;
      const currentCard = page.locator('[data-feedback-anchor]');
      await expect(currentCard).toHaveCount(1);
      await expect(currentCard.locator('.report-workspace__card-kicker')).toContainText(`批注 ${index + 1}`);
      await expect(currentCard).toContainText(criterion.reason);
      await expect(page.locator('.report-workspace__marker')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^定位(?:原文|学生稿)：/ })).toHaveCount(0);
      if (code === 'A') await expect(currentCard).toContainText('两部作品的叙述者都选择沉默');
      if (index < 3) {
        await page.getByRole('button', { name: '下一条', exact: true }).click();
      } else {
        await expect(page.getByRole('button', { name: '下一条', exact: true })).toBeDisabled();
      }
    }
  } finally {
    await deleteStudent(student.id);
  }
});


test('Paper 2 无定位原文按钮，原句失配时只高亮并聚焦对应段落', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    await page.goto(`/reports/${fixture.reportId}`);
    await page.getByRole('tab', { name: '段落批注 4' }).click();
    // Paper 2 只有学生稿面板：不出现「定位原文」按钮，定位文案统一为「定位学生稿」。
    await expect(page.getByRole('button', { name: /^定位原文：/ })).toHaveCount(0);
    await page.getByRole('button', { name: '定位学生稿：批注 1，第 1 段', exact: true }).click();

    const paragraph = page.locator('[data-origin-paragraph="1"][data-origin-anchor="evidence:0:C:2"]');
    await expect(paragraph).toHaveAttribute('data-selected', 'true');
    await expect(paragraph).toBeFocused();
    await expect(page.locator('mark[data-origin-anchor]')).toHaveCount(0);

    // 返回批注/建议入口：点击后回到对应卡片并恢复焦点到触发按钮。
    const returnButton = page.getByRole('button', { name: '返回批注/建议', exact: true });
    await expect(returnButton).toBeVisible();
    await returnButton.click();
    await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: '定位学生稿：批注 1，第 1 段', exact: true })).toBeFocused();
  } finally {
    await deleteStudent(student.id);
  }
});

test('定位到原文/学生稿后出现返回批注/建议入口，返回后焦点恢复到触发按钮', async ({ page }) => {
  await page.goto('/sample-report');
  const returnButton = page.getByRole('button', { name: '返回批注/建议', exact: true });
  await expect(returnButton).toHaveCount(0);

  // 定位到学生稿 → 返回入口出现；返回后回到对应卡片且焦点在触发按钮。
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  await page.getByRole('button', { name: '下一条', exact: true }).click();
  await page.getByRole('button', { name: essayEvidenceLocator('B', 3), exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor="evidence:0:B:1"]')).toBeFocused();
  await expect(returnButton).toBeVisible();
  await returnButton.click();
  await expect(returnButton).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '段落批注 4' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-feedback-anchor="evidence:0:B:1"]')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByRole('button', { name: essayEvidenceLocator('B', 3), exact: true })).toBeFocused();

  // 定位到被分析原文 → 返回后焦点恢复到「定位原文」按钮。
  await page.getByRole('button', { name: sourceEvidenceLocator('B', 1), exact: true }).click();
  await expect(page.locator('mark[data-source-anchor="evidence:0:B:1"]')).toBeFocused();
  await returnButton.click();
  await expect(page.getByRole('button', { name: sourceEvidenceLocator('B', 1), exact: true })).toBeFocused();

  // 建议卡片同样支持返回与焦点恢复。
  await page.getByRole('tab', { name: '修改建议 3' }).click();
  await page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor="suggestion:0:0"]')).toBeFocused();
  await returnButton.click();
  await expect(page.getByRole('tab', { name: '修改建议 3' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-feedback-anchor="suggestion:0:0"]')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true })).toBeFocused();

  // 返回后再次点击同一定位按钮可重新定位，再点一次取消定位时返回入口随之消失。
  await page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor="suggestion:0:0"]')).toBeFocused();
  await expect(returnButton).toBeVisible();
  await page.getByRole('button', { name: '定位学生稿：建议 1，第 3 段', exact: true }).click();
  await expect(page.locator('mark[data-origin-anchor], mark[data-source-anchor]')).toHaveCount(0);
  await expect(returnButton).toHaveCount(0);
});

test('总评只保留总分/教练先说问题/下一步，建议文案不重复且查看修改建议跳转建议页签', async ({ page }) => {
  await page.goto('/sample-report');
  await expect(page.getByRole('tab', { name: '总评' })).toHaveAttribute('aria-selected', 'true');
  const overview = page.locator('.report-workspace__tab-panel');
  await expect(overview.locator('#workspace-total-score')).toBeVisible();
  await expect(overview.locator('#workspace-coach-heading')).toHaveText('教练先说问题');
  await expect(overview.locator('#workspace-next-heading')).toHaveText('下一步');
  await expect(overview.locator('#workspace-priority-heading')).toHaveCount(0);
  await expect(overview).not.toContainText('优先修改建议');
  // 总评不出现任何建议的 action 文案（问题与改法只在「修改建议」页签）。
  await expect(overview).not.toContainText('挑一个意象写透');
  await expect(overview).not.toContainText('把第四段改为推进段');
  await expect(overview).not.toContainText('统一使用「隐喻」');
  const viewSuggestions = page.getByRole('button', { name: '查看修改建议', exact: true });
  await expect(viewSuggestions).toBeVisible();
  await expect(viewSuggestions).toHaveClass(/button-primary/);
  await viewSuggestions.click();
  await expect(page.getByRole('tab', { name: '修改建议 3' })).toHaveAttribute('aria-selected', 'true');
});

test('移动端定位按钮与批注胶囊（含聚合区）满足 44px 且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample-report');

  const markerHitArea = () => (
    elements: Element[],
  ) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    const inset = window.getComputedStyle(element, '::before').inset.split(/\s+/).map((value) => parseFloat(value));
    const top = inset[0] || 0;
    const right = inset[1] ?? top;
    const bottom = inset[2] ?? top;
    const left = inset[3] ?? right;
    return { width: rect.width - left - right, height: rect.height - top - bottom };
  });

  // 定位按钮：批注卡片中的「定位原文/学生稿」≥44×44。
  await page.getByRole('tab', { name: '段落批注 4' }).click();
  const locateSizes = await page.locator('.report-workspace__locate').evaluateAll((els) => (
    els.map((element) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }))
  ));
  expect(locateSizes.length).toBeGreaterThan(0);
  for (const size of locateSizes) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  // 学生稿行内批注胶囊：::before 扩命中区后 ≥44×44。
  await page.getByRole('button', { name: '学生稿', exact: true }).click();
  const inlineMarkers = page.locator('.report-workspace__essay-panel .report-workspace__marker');
  const inlineAreas = await inlineMarkers.evaluateAll(markerHitArea());
  expect(inlineAreas.length).toBeGreaterThan(0);
  for (const size of inlineAreas) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }

  // 聚合区：段尾聚合区渲染、条目行 ≥44px 且不产生横向溢出。
  await page.getByRole('button', { name: '原文', exact: true }).click();
  const summary = page.locator('.report-workspace__marker-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toHaveAttribute('aria-label', '本段 4 条批注聚合到段尾');
  await expect(summary.locator('.report-workspace__marker-summary-item')).toHaveCount(4);
  await expect(summary.locator('.report-workspace__marker-summary-item').first().locator('.report-workspace__marker')).toHaveAttribute('aria-pressed', 'false');
  const summaryAreas = await summary.locator('.report-workspace__marker').evaluateAll(markerHitArea());
  expect(summaryAreas.length).toBe(4);
  for (const size of summaryAreas) {
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
  }
  const summaryBounds = await summary.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right };
  });
  expect(summaryBounds.left).toBeGreaterThanOrEqual(0);
  expect(summaryBounds.right).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('断点变化保留用户手动选择的视图，除非视图在当前断点不存在', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/sample-report');
  const source = page.locator('.report-workspace__source-panel');
  const essay = page.locator('.report-workspace__essay-panel');
  const feedback = page.locator('.report-workspace__feedback-panel');

  // 中屏初始默认学生稿+反馈视图。
  await expect(essay).toBeVisible();
  await expect(source).toBeHidden();
  await expect(feedback).toBeVisible();

  // 手动选择原文后跨断点保持，不再被断点变化重置。
  await page.getByRole('button', { name: '原文', exact: true }).click();
  await expect(source).toBeVisible();
  await expect(essay).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(source).toBeVisible();
  await expect(essay).toBeHidden();
  await expect(feedback).toBeHidden();
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(source).toBeVisible();
  await expect(essay).toBeHidden();

  // 经过桌面断点（视图切换控件隐藏）再回到中屏，选择依然保留。
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(source).toBeVisible();
  await expect(essay).toBeVisible();
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(source).toBeVisible();
  await expect(essay).toBeHidden();

  // 移动端手动选择学生稿，放大到中屏仍保持学生稿视图。
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(source).toBeVisible();
  await page.getByRole('button', { name: '学生稿', exact: true }).click();
  await expect(essay).toBeVisible();
  await expect(source).toBeHidden();
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(essay).toBeVisible();
  await expect(source).toBeHidden();
  await expect(feedback).toBeVisible();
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
    // 总评空态：下一步区块显示空态文案，不渲染「查看修改建议」按钮。
    const overview = page.locator('.report-workspace__tab-panel');
    await expect(overview.locator('#workspace-next-heading')).toBeVisible();
    await expect(overview.locator('.report-workspace__empty-copy')).toHaveText('当前应答暂无修改建议。');
    await expect(page.getByRole('button', { name: '查看修改建议', exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: '修改建议 0' }).click();
    await expect(page.getByRole('heading', { name: '暂无修改建议' })).toBeVisible();
    await expect(page.locator('.report-workspace__tab-panel')).toContainText('当前应答没有修改建议');
  } finally {
    await deleteStudent(student.id);
  }
});

for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }]) {
  test(`移动报告 ${viewport.width}×${viewport.height} 无横向溢出和面板双滚动`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/sample-report');
    const grid = page.locator('.report-workspace__grid');
    const panel = page.locator('.report-workspace__feedback-panel');
    const scroller = page.locator('.report-workspace__feedback-scroll');
    await expect(panel).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(grid).toHaveCSS('overflow', 'visible');
    await expect(panel).toHaveCSS('overflow', 'visible');
    await expect(scroller).toHaveCSS('overflow-y', 'visible');
    expect(await scroller.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  });
}
