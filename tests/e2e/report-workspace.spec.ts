import { expect, test } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport as publicSampleReport } from '@/lib/sample-report';
import { adminClient, createStudent, deleteStudent, grantPilotAccess, login, sampleReport as seededSampleReport, seedReport } from './helpers';

test('样例报告：顶部被分析原文默认收起，整页只有一份带批注的学生文章，下方详报常驻', async ({ page }) => {
  await page.goto('/sample-report');
  const details = page.locator('details.report-workspace__source-panel');
  const essay = page.locator('.report-workspace__essay-card');
  const detail = page.locator('.report-workspace__detail');

  await expect(page.getByRole('heading', { level: 1 })).toContainText('样例 · Paper 1 文本分析');
  expect(await details.evaluate((element) => element.hasAttribute('open'))).toBe(false);
  await expect(details.locator('.report-workspace__source-scroll')).toBeHidden();

  // 整页只保留一份学生文章，行内批注可见，亮点/待提升区分清楚。
  await expect(essay).toHaveCount(1);
  await expect(essay.locator('.report-workspace__annotation-legend')).toContainText('亮点 4');
  await expect(essay.locator('.report-workspace__annotation-legend')).toContainText('待提升 4');
  await expect(essay.locator('.report-workspace__annotation-marker')).toHaveCount(8);
  await expect(essay.locator('.report-workspace__annotation-highlight--strength')).not.toHaveCount(0);
  await expect(essay.locator('.report-workspace__annotation-highlight--issue')).not.toHaveCount(0);
  await expect(essay).toContainText('本文认为，作者借水的意象与今昔对比呈现归乡者的陌生感');
  await expect(essay).toContainText('作者用了大量水的意象，还有今昔对比。');

  // 旧版三页签、分页、定位入口与出处全部下线。
  await expect(page.locator('.report-workspace__tabs, .report-workspace__pagination, .report-workspace__locate, .report-workspace__mobile-view')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /定位原文|定位学生稿/ })).toHaveCount(0);
  await expect(page.locator('.report-workspace .citation-links')).toHaveCount(0);
  await expect(page.locator('.report-workspace')).not.toContainText('出处');

  // 下方详细报告无需切换页签即可看到。
  await expect(detail.getByRole('heading', { name: '详细报告', exact: true })).toBeVisible();
  await expect(detail.getByRole('heading', { name: '总评', exact: true })).toBeVisible();
  await expect(detail).toContainText(publicSampleReport.overallEvaluation!);
  await expect(detail.locator('.report-workspace__criterion-card')).toHaveCount(4);
  await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(3);
  await expect(detail).toContainText('提升方向');
  await expect(detail).toContainText(publicSampleReport.nextTime);

  // 样例页操作与页脚文案保持正确。
  await expect(page.getByRole('link', { name: '按建议修改' })).toHaveCount(0);
  const sampleActions = page.locator('.report-workspace__actions');
  await expect(sampleActions.getByRole('link', { name: '登录后继续使用', exact: true })).toHaveAttribute('href', '/login');
  await expect(sampleActions.getByRole('button', { name: '导出 PDF', exact: true })).toBeVisible();
  const footer = page.locator('footer.site-footer');
  await expect(footer).not.toContainText('评分有出处');
  await expect(footer).toContainText('修改有方向');
  await expect(footer).toContainText('AI 反馈不能替代教师最终评价');

  // 展开被分析原文可查看，再次点击收起。
  await details.locator('summary').click();
  expect(await details.evaluate((element) => element.hasAttribute('open'))).toBe(true);
  await expect(details.locator('.report-workspace__source-scroll')).toBeVisible();
  await expect(details).toContainText('多年后，叙述者重返江边旧居。');
  await details.locator('summary').click();
  expect(await details.evaluate((element) => element.hasAttribute('open'))).toBe(false);
});

test('点击文章里的批注标记：桌面端右侧弹出讲解，可切换上一条/下一条、关闭并恢复焦点', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sample-report');
  const marker = page.locator('[data-annotation-marker="annotation:0:3"]');
  await expect(page.locator('.report-workspace__annotation-panel')).toHaveCount(0);

  await marker.click();
  const panel = page.locator('.report-workspace__annotation-panel');
  await expect(panel).toBeVisible();
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toContainText('待提升');
  await expect(panel).toContainText('批注 4 / 8');
  await expect(panel.getByRole('heading', { name: '只罗列手法，没有分析效果', exact: true })).toBeVisible();
  await expect(panel).toContainText('评分标准 B · 分析与评价 · 3 / 5');
  await expect(panel.locator('.report-workspace__annotation-quote')).toHaveText('“作者用了大量水的意象，还有今昔对比。”');
  await expect(panel.locator('.report-workspace__annotation-section').filter({ hasText: '问题在哪' })).toContainText('属于“贴标签”式分析');
  await expect(panel.locator('.report-workspace__annotation-section').filter({ hasText: '怎么改' })).toContainText('要选一处具体词句写透');

  // 桌面端：右侧讲解栏与文章并排，不遮挡文章。
  const essayBox = await page.locator('.report-workspace__essay-card').boundingBox();
  const panelBox = await panel.boundingBox();
  expect(essayBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.x).toBeGreaterThanOrEqual(essayBox!.x + essayBox!.width);
  expect(panelBox!.y).toBeLessThan(essayBox!.y + essayBox!.height);

  await panel.getByRole('button', { name: /下一条/ }).click();
  await expect(panel.getByRole('heading', { name: '术语混用，评价空泛', exact: true })).toBeVisible();
  await expect(panel).toContainText('批注 5 / 8');
  await expect(page.locator('[data-annotation-marker="annotation:0:4"]')).toHaveAttribute('aria-pressed', 'true');

  await panel.getByRole('button', { name: /上一条/ }).click();
  await expect(panel.getByRole('heading', { name: '只罗列手法，没有分析效果', exact: true })).toBeVisible();
  await expect(panel).toContainText('批注 4 / 8');

  await panel.getByRole('button', { name: '关闭批注', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(marker).toBeFocused();
  await expect(marker).toHaveAttribute('aria-pressed', 'false');
});

test('点击高亮句子也能打开批注；亮点展示好在哪与如何保持，Esc 可关闭', async ({ page }) => {
  await page.goto('/sample-report');
  const mark = page.locator('mark[data-annotation-id="annotation:0:0"]');
  await expect(mark).toHaveText('本文认为，作者借水的意象与今昔对比呈现归乡者的陌生感');
  await mark.click();
  const panel = page.locator('.report-workspace__annotation-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('亮点');
  await expect(panel.getByRole('heading', { name: '开篇立论清晰', exact: true })).toBeVisible();
  await expect(panel.locator('.report-workspace__annotation-quote')).toHaveText('“本文认为，作者借水的意象与今昔对比呈现归乡者的陌生感”');
  await expect(panel.locator('.report-workspace__annotation-section').filter({ hasText: '好在哪' })).toContainText('开头直接亮出中心论点');
  await expect(panel.locator('.report-workspace__annotation-section').filter({ hasText: '如何保持' })).toContainText('保持开篇直接回应引导题的写法');
  await expect(panel.getByRole('button', { name: /上一条/ })).toBeDisabled();

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-annotation-marker="annotation:0:0"]')).toBeFocused();
});

test('打印样例保留原文、评分、总评、逐句批注与建议，不输出现场引证、出处与定位按钮', async ({ page }) => {
  await page.goto('/sample-report');
  await page.emulateMedia({ media: 'print' });
  const printed = page.locator('.report-workspace__print');
  await expect(printed).toBeVisible();
  await expect(page.locator('.report-workspace__screen')).toBeHidden();
  await expect(printed.locator('.report-print__source')).toHaveCount(1);
  await expect(printed.locator('.report-print__source-paragraph')).toHaveCount(1);
  await expect(printed.locator('.report-print__essay')).toHaveCount(1);
  await expect(printed.locator('.report-print__paragraph')).toHaveCount(5);
  await expect(printed.locator('.report-print__criterion')).toHaveCount(4);
  await expect(printed.locator('.report-print__suggestion')).toHaveCount(3);
  await expect(printed.locator('.report-print__annotation')).toHaveCount(8);
  await expect(printed.locator('.report-print__overall-evaluation')).toContainText(publicSampleReport.overallEvaluation!);
  await expect(printed).toContainText('提升方向：');
  await expect(printed).toContainText('属于“贴标签”式分析');
  await expect(printed.locator('.report-print__evidence')).toHaveCount(0);
  await expect(printed).not.toContainText('出处');
  await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();

  const pdf = await page.pdf({ format: 'A4' });
  expect(pdf.length).toBeGreaterThan(10_000);
});

test('移动端：文章与详报纵向阅读，点击批注从底部弹出详情且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample-report');
  const essay = page.locator('.report-workspace__essay-card');
  const detail = page.locator('.report-workspace__detail');
  await expect(essay).toBeVisible();
  await expect(detail).toBeVisible();
  const essayBox = await essay.boundingBox();
  const detailBox = await detail.boundingBox();
  expect(detailBox!.y).toBeGreaterThanOrEqual(essayBox!.y + essayBox!.height);

  const marker = page.locator('[data-annotation-marker="annotation:0:3"]');
  const markerBox = await marker.boundingBox();
  expect(markerBox!.height).toBeGreaterThanOrEqual(44);

  await marker.click();
  const panel = page.locator('.report-workspace__annotation-panel');
  await expect(panel).toBeVisible();
  await expect(page.locator('.report-workspace__annotation-backdrop')).toBeVisible();
  await expect(panel).toHaveCSS('position', 'fixed');
  const panelBox = await panel.boundingBox();
  expect(panelBox!.width).toBeGreaterThanOrEqual(389);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(846);
  await expect(panel.getByRole('heading', { name: '只罗列手法，没有分析效果', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: /下一条/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

  await panel.getByRole('button', { name: '关闭批注', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.report-workspace__annotation-backdrop')).toHaveCount(0);
});

test('宽屏文章居中、批注详情在右；窄屏改为底部抽屉，始终只有一份文章', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sample-report');
  await expect(page.locator('.report-workspace__essay-card')).toHaveCount(1);
  await page.locator('[data-annotation-marker="annotation:0:0"]').click();
  const panel = page.locator('.report-workspace__annotation-panel');
  await expect(panel).toBeVisible();
  const wideEssay = await page.locator('.report-workspace__essay-card').boundingBox();
  const widePanel = await panel.boundingBox();
  expect(widePanel!.x).toBeGreaterThanOrEqual(wideEssay!.x + wideEssay!.width);

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(page.locator('.report-workspace__essay-card')).toHaveCount(1);
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('position', 'fixed');
  await expect(page.locator('.report-workspace__annotation-backdrop')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('没有建议时详细报告显示真实空状态并隐藏下一步修改按钮', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const report = { ...seededSampleReport(student.id), suggestions: [] };
    const { error } = await adminClient().from('reports').update({ report }).eq('id', fixture.reportId);
    expect(error).toBeNull();
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.getByRole('link', { name: '按建议修改' })).toHaveCount(0);
    const detail = page.locator('.report-workspace__detail');
    await expect(detail).toContainText('当前应答暂无修改建议。');
    await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(0);
    await expect(detail.locator('#report-next-heading')).toBeVisible();
    await expect(detail).toContainText(seededSampleReport(student.id).nextTime);
  } finally {
    await deleteStudent(student.id);
  }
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
  // 应答 2 模拟没有逐句批注字段的旧报告：界面应从四项评分标准自动派生批注。
  delete secondResponse.annotations;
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

test('Paper 1 HL 切换应答时，批注文章与下方详报同步更新，批注详情随之关闭', async ({ page }) => {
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
    const essayCard = page.locator('.report-workspace__essay-card');
    const detail = page.locator('.report-workspace__detail');
    await expect(detail.locator('.report-workspace__total-score')).toContainText('30');
    await expect(detail.locator('.report-workspace__response-score')).toContainText('当前应答 1：14 / 20');
    await expect(essayCard).toContainText('本文认为，作者借水的意象与今昔对比');
    await expect(detail).toContainText('第一篇首要问题');
    await expect(detail).not.toContainText('第二篇首要问题');
    await expect(page.getByRole('link', { name: '按建议修改' })).toHaveAttribute('href', `/reports/new?revise=${revision!.id}`);

    // 打开批注详情后切换应答：文章和详报更新，详情关闭。
    await page.locator('.report-workspace__annotation-marker').first().click();
    await expect(page.locator('.report-workspace__annotation-panel')).toBeVisible();
    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await expect(page.locator('.report-workspace__annotation-panel')).toHaveCount(0);
    await expect(essayCard).toContainText('第二篇应答从不同角度开篇');
    await expect(essayCard).not.toContainText('本文认为，作者借水的意象与今昔对比');
    await expect(detail.locator('.report-workspace__response-score')).toContainText('当前应答 2：16 / 20');
    await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(1);
    await expect(detail).toContainText('第二篇首要问题');
    await expect(detail).toContainText('第二篇首要改法');
    await expect(detail).not.toContainText('第一篇首要问题');

    // 应答 2 没有逐句批注字段时，从四项评分标准派生 4 条批注，可点击查看。
    const secondMarker = page.locator('[data-annotation-marker="annotation:1:derived:A:0"]');
    await expect(secondMarker).toBeVisible();
    await secondMarker.click();
    const panel = page.locator('.report-workspace__annotation-panel');
    await expect(panel).toContainText('亮点');
    await expect(panel).toContainText('评分标准 A · 理解、了解与诠释 · 4 / 5');
    await expect(panel).toContainText('好在哪');

    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__source')).toHaveCount(2);
    await expect(printed.locator('.report-print__essay')).toHaveCount(2);
    await expect(printed.locator('.report-print__criterion')).toHaveCount(8);
    await expect(printed.locator('.report-print__suggestion')).toHaveCount(2);
    await expect(printed.locator('.report-print__annotation')).not.toHaveCount(0);
    await expect(printed.locator('.report-print__evidence')).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});

test('Paper 1 旧报告缺新字段时仍可阅读：自动派生 4 条批注与兜底总评，建议完整展示', async ({ page }) => {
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
    delete report.overallEvaluation;
    delete report.responses[0].annotations;
    for (const criterion of report.responses[0].criteria) {
      delete criterion.improvement;
      delete criterion.sourceEvidence;
    }
    report.suggestions = report.suggestions.filter((suggestion) => suggestion.responseIndex === 0);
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
    const essayCard = page.locator('.report-workspace__essay-card');
    await expect(essayCard.locator('.report-workspace__annotation-marker')).toHaveCount(4);
    const marker = page.locator('[data-annotation-marker="annotation:0:derived:B:1"]');
    await marker.click();
    const panel = page.locator('.report-workspace__annotation-panel');
    await expect(panel).toContainText('待提升');
    await expect(panel).toContainText('评分标准 B · 分析与评价 · 3 / 5');
    await expect(panel).toContainText('问题在哪');
    await expect(panel).toContainText('怎么改');

    const detail = page.locator('.report-workspace__detail');
    await expect(detail).toContainText('当前总分 14 / 20。');
    await expect(detail).toContainText('已经做好的地方');
    await expect(detail.locator('.report-workspace__criterion-card')).toHaveCount(4);
    await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(1);
    await expect(detail).toContainText('第一篇首要改法');
    await expect(detail).not.toContainText('旧报告未保存');

    await page.emulateMedia({ media: 'print' });
    const printed = page.locator('.report-workspace__print');
    await expect(printed.locator('.report-print__criterion')).toHaveCount(4);
    await expect(printed.locator('.report-print__suggestion')).toHaveCount(1);
    await expect(printed.locator('.report-print__annotation')).toHaveCount(4);
  } finally {
    await deleteStudent(student.id);
  }
});

test('旧输入校验失败时文章显示真实空状态，下方详报仍完整展示评分与建议', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const { error } = await adminClient().from('essay_revisions').update({ input: { content: '旧版正文，没有标准字段。' } }).eq('id', fixture.revisionId);
    expect(error).toBeNull();
    await page.goto(`/reports/${fixture.reportId}`);

    await expect(page.getByRole('heading', { name: '原文暂不可用' })).toBeVisible();
    await expect(page.locator('.report-workspace__essay-card .report-workspace__annotation-marker')).toHaveCount(0);
    const detail = page.locator('.report-workspace__detail');
    await expect(detail.locator('.report-workspace__total-score')).toContainText('24');
    const criteria = seededSampleReport(student.id).responses[0].criteria;
    for (const criterion of criteria) {
      const card = detail.locator(`[data-criterion="${criterion.criterion}"]`);
      await expect(card).toContainText(criterion.reason);
    }
    await expect(detail.locator('.report-workspace__suggestion-item')).toHaveCount(1);
    await expect(detail).toContainText('手法分析先于意义评价');
  } finally {
    await deleteStudent(student.id);
  }
});

test('Paper 2 无被分析原文折叠栏，同样以带批注的单篇文章 + 下方详报展示', async ({ page }) => {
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
    await page.goto(`/reports/${fixture.reportId}`);
    await expect(page.locator('details.report-workspace__source-panel')).toHaveCount(0);
    const essayCard = page.locator('.report-workspace__essay-card');
    await expect(essayCard).toHaveCount(1);
    await expect(essayCard).toContainText('两部作品的叙述者都选择沉默。');
    await expect(essayCard.locator('.report-workspace__annotation-marker')).toHaveCount(4);
    // 旧 Paper 2 报告派生批注：A 项 8/10 为亮点。
    const marker = page.locator('[data-annotation-marker="annotation:0:derived:A:0"]');
    await marker.click();
    const panel = page.locator('.report-workspace__annotation-panel');
    await expect(panel).toContainText('亮点');
    await expect(panel).toContainText('评分标准 A · 理解、了解与诠释 · 8 / 10');
    await expect(panel).toContainText('好在哪');
    await expect(page.locator('.report-workspace__detail .report-workspace__criterion-card')).toHaveCount(4);
    await expect(page.locator('.report-workspace__detail .report-workspace__suggestion-item')).toHaveCount(1);
    await expect(page.locator('.report-workspace__detail')).toContainText('手法分析先于意义评价');
    await expect(page.getByRole('button', { name: /^定位(?:原文|学生稿)：/ })).toHaveCount(0);
    await expect(page.locator('.report-workspace .citation-links')).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});
