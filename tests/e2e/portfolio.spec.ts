import { expect, test, type Page } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import {
  adminClient,
  bindReportCredit,
  createStudent,
  deleteStudent,
  grantReportCredits,
  login,
} from './helpers';

const E2E = {
  draftTitle: 'E2E_PORTFOLIO_DRAFT_TITLE_01',
  draftQuestion: 'E2E_PORTFOLIO_PAPER2_QUESTION_02',
  draftWorks: 'E2E_PORTFOLIO_PAPER2_WORKS_03',
  draftContent: 'E2E_PORTFOLIO_PAPER2_CONTENT_04',
  title: 'E2E_PORTFOLIO_UNLOCKED_TITLE_05',
  source: 'E2E_PORTFOLIO_SOURCE_06',
  guiding: 'E2E_PORTFOLIO_GUIDING_07',
  essay: 'E2E_PORTFOLIO_STUDENT_ESSAY_08',
  feedback: 'E2E_PORTFOLIO_FEEDBACK_09',
  suggestion: 'E2E_PORTFOLIO_SUGGESTION_10',
  question: 'E2E_PORTFOLIO_REFLECTION_QUESTION_11',
  answer: 'E2E_PORTFOLIO_REFLECTION_ANSWER_12',
  locked: 'E2E_PORTFOLIO_LOCKED_SECRET_13',
  other: 'E2E_PORTFOLIO_OTHER_SECRET_14',
} as const;

function paper1(userId: string): { input: GradingInput; report: GradingReport } {
  const input: GradingInput = {
    course: 'language_literature', level: 'SL', assessmentType: 'paper1',
    responses: [{
      sourceText: `${E2E.source} 叙述者经过渡口，暮色覆盖水面，原文长度满足要求。`,
      guidingQuestion: `${E2E.guiding} 作者如何通过意象表现归乡经验？`,
      content: `${E2E.essay} 学生正文分析渡口与暮色如何共同建构归乡者的迟疑，并联系读者反应。`,
    }],
  };
  const report: GradingReport = {
    userId, assessmentType: 'paper1', level: 'SL', totalScore: 14, maxScore: 20,
    responses: [{
      responseIndex: 0, score: 14, maxScore: 20,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion, score: 3, maxScore: 5,
        reason: criterion === 'A' ? `${E2E.feedback} 需要更紧密地联系作者选择与读者理解。` : `标准 ${criterion} 评语`,
        strengths: criterion === 'A' ? ['能够识别关键意象'] : [],
        citations: [], sourceEvidence: { paragraph: 1, excerpt: '暮色覆盖水面' },
        essayEvidence: { paragraph: 1, excerpt: '渡口与暮色' },
      })),
    }],
    suggestions: [{
      responseIndex: 0, paragraph: 1, problem: E2E.suggestion,
      action: '补写意象如何引导读者理解人物处境。',
      sourceEvidence: { paragraph: 1, excerpt: '暮色覆盖水面' },
      essayEvidence: { paragraph: 1, excerpt: '渡口与暮色' },
    }],
    nextTime: '每次提出判断后，都继续解释形式选择产生的效果。',
  };
  return { input, report };
}

function paper2(userId: string, titleMarker: string): { input: GradingInput; report: GradingReport } {
  const input: GradingInput = {
    course: 'language_literature', level: 'HL', assessmentType: 'paper2',
    question: `${E2E.draftQuestion} 两部作品如何表现沉默？`,
    works: [`${E2E.draftWorks}作品甲`, '作品乙'],
    content: `${E2E.draftContent} 学生正文比较两位叙述者的沉默，并分析其与人物处境的关系。`,
  };
  const report: GradingReport = {
    userId, assessmentType: 'paper2', level: 'HL', totalScore: 20, maxScore: 30,
    responses: [{
      responseIndex: 0, score: 20, maxScore: 30,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion, score: 4, maxScore: ['A', 'B'].includes(criterion) ? 10 : 5,
        reason: `${titleMarker} 不应对本人可见的评语`, strengths: [], citations: [],
        essayEvidence: { paragraph: 1, excerpt: '沉默' },
      })),
    }],
    suggestions: [], nextTime: `${titleMarker} 不应进入检索`,
  };
  return { input, report };
}

async function insertVersion(userId: string, title: string, fixture: { input: GradingInput; report: GradingReport }, origin: 'saved_draft' | 'submitted') {
  const admin = adminClient();
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: userId, course: 'language_literature', level: fixture.input.level,
    assessment_type: fixture.input.assessmentType, title,
  }).select('id').single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: userId, revision_number: 1, input: fixture.input,
    origin, created_at: '2026-12-08T08:00:00.000Z',
  }).select('id').single();
  if (revisionError) throw revisionError;
  return { essayId: essay.id as string, revisionId: revision.id as string };
}

async function insertReport(userId: string, revisionId: string, report: GradingReport, createdAt: string) {
  const { data, error } = await adminClient().from('reports').insert({
    revision_id: revisionId, user_id: userId, status: 'complete', total_score: report.totalScore,
    max_score: report.maxScore, guide_version: 'language-literature-2021', report, created_at: createdAt,
  }).select('id').single();
  if (error) throw error;
  return data.id as string;
}

async function seedReflection(userId: string, reportId: string) {
  const admin = adminClient();
  const { data: conversation, error: conversationError } = await admin.from('conversations').insert({
    user_id: userId, title: 'Portfolio E2E 完整解读', context: {},
  }).select('id').single();
  if (conversationError) throw conversationError;
  const { data: userMessage, error: userError } = await admin.from('messages').insert({
    conversation_id: conversation.id, user_id: userId, role: 'user', content: E2E.question, kind: 'question',
    structured_content: {
      contextObject: { type: 'report', id: reportId },
      reflection: { responseIndex: 0, anchorId: 'evidence:0:A:0' },
    },
  }).select('id').single();
  if (userError) throw userError;
  const { error: assistantError } = await admin.from('messages').insert({
    conversation_id: conversation.id, user_id: userId, role: 'assistant', content: E2E.answer, kind: 'answer',
    structured_content: {
      kind: 'reply',
      reflection: { reportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: userMessage.id },
    },
  });
  if (assistantError) throw assistantError;
}

async function fillCredentials(page: Page, email: string, password: string) {
  await page.getByLabel('邮箱').fill(email);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}

test('匿名访问统一登录，next 保留查询参数并在登录后回到学习档案', async ({ page }) => {
  const student = await createStudent();
  try {
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.211' });
    await page.goto('/portfolio?from=anonymous');
    await expect(page).toHaveURL(/\/login\?/);
    const loginUrl = new URL(page.url());
    expect(loginUrl.searchParams.get('auth')).toBe('required');
    expect(loginUrl.searchParams.get('next')).toBe('/portfolio?from=anonymous');
    await fillCredentials(page, student.email, student.password);
    await expect(page).toHaveURL(/\/portfolio\?from=anonymous$/);
    await expect(page.locator('main.shell#content')).toBeVisible();
    await expect(page.getByRole('heading', { name: '学习档案', exact: true })).toBeVisible();
  } finally {
    await deleteStudent(student.id);
  }
});

test('本人档案逐字段搜索、零隐藏泄露、来源操作与 390px 布局完整可用', async ({ page }) => {
  test.setTimeout(60_000);
  const student = await createStudent();
  const other = await createStudent();
  let lockedReportId = '';
  try {
    await grantReportCredits(student.id, 8);
    const draftFixture = paper2(student.id, 'draft');
    const draft = await insertVersion(student.id, E2E.draftTitle, draftFixture, 'saved_draft');
    const unlockedFixture = paper1(student.id);
    const unlocked = await insertVersion(student.id, E2E.title, unlockedFixture, 'saved_draft');
    const oldReportId = await insertReport(student.id, unlocked.revisionId, unlockedFixture.report, '2026-12-09T08:00:00.000Z');
    const primaryReportId = await insertReport(student.id, unlocked.revisionId, {
      ...unlockedFixture.report, totalScore: 15,
    }, '2026-12-10T08:00:00.000Z');
    await bindReportCredit(student.id, oldReportId);
    await bindReportCredit(student.id, primaryReportId);
    await seedReflection(student.id, primaryReportId);

    const lockedFixture = paper2(student.id, E2E.locked);
    const locked = await insertVersion(student.id, E2E.locked, lockedFixture, 'submitted');
    lockedReportId = await insertReport(student.id, locked.revisionId, lockedFixture.report, '2026-12-12T08:00:00.000Z');
    const otherFixture = paper2(other.id, E2E.other);
    const otherVersion = await insertVersion(other.id, E2E.other, otherFixture, 'saved_draft');
    await insertReport(other.id, otherVersion.revisionId, otherFixture.report, '2026-12-13T08:00:00.000Z');

    await login(page, student.email, student.password);
    await page.goto('/portfolio');
    const cards = page.locator('[data-portfolio-item]');
    await expect(cards).toHaveCount(2);
    const count = page.getByRole('status', { name: '搜索结果计数' });
    await expect(count).toHaveText('共 2 个学习版本');
    await expect(page.getByRole('link', { name: '学习档案', exact: true })).toHaveAttribute('aria-current', 'page');
    const search = page.getByRole('searchbox', { name: '搜索学习档案' });
    await expect(search).toBeVisible();
    const mergedCard = page.locator(`[data-portfolio-item="${unlocked.revisionId}"]`);
    const draftCard = page.locator(`[data-portfolio-item="${draft.revisionId}"]`);
    await expect(mergedCard).toContainText('已保存草稿');
    await expect(mergedCard).toContainText('已解锁报告');
    await expect(mergedCard.locator('[data-portfolio-report-ids]')).toHaveCount(0);

    for (const query of [
      E2E.title, E2E.source, E2E.guiding, E2E.essay, E2E.feedback, E2E.suggestion,
      E2E.question, E2E.answer, '2026-12-10', E2E.draftTitle, E2E.draftQuestion,
      E2E.draftWorks, E2E.draftContent,
    ]) {
      await search.fill(query);
      await expect(cards, query).toHaveCount(1);
      await expect(count, query).toContainText('1 / 2');
      const expectedCard = [E2E.draftTitle, E2E.draftQuestion, E2E.draftWorks, E2E.draftContent].includes(query)
        ? draftCard : mergedCard;
      await expect(expectedCard).toBeVisible();
      await expect(expectedCard.locator('.portfolio-match')).not.toBeEmpty();
      await expect(expectedCard.locator('.portfolio-excerpt').first()).toBeVisible();
    }

    await page.getByRole('button', { name: '清除搜索', exact: true }).click();
    await expect(cards).toHaveCount(2);
    const displayedDate = (await mergedCard.locator('time').first().textContent())!.trim();
    await search.fill(displayedDate);
    await expect(cards).toHaveCount(1);
    await expect(mergedCard).toBeVisible();

    await search.fill('E2E_PORTFOLIO_NO_RESULTS');
    await expect(cards).toHaveCount(0);
    await expect(page.getByText('没有匹配的学习档案', { exact: true })).toBeVisible();
    await expect(count).toContainText('0 / 2');
    await page.getByRole('button', { name: '清除搜索', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(cards).toHaveCount(2);
    await expect(count).toHaveText('共 2 个学习版本');

    for (const secret of [E2E.locked, E2E.other]) {
      await expect(page.getByText(secret, { exact: false })).toHaveCount(0);
      expect(await page.locator('body').textContent()).not.toContain(secret);
      await search.fill(secret);
      await expect(cards).toHaveCount(0);
      await expect(page.getByText(secret, { exact: false })).toHaveCount(0);
    }
    await page.getByRole('button', { name: '清除搜索', exact: true }).click();
    await expect(page.locator('body')).not.toContainText('共 3 个学习版本');
    await expect(page.locator(`a[href="/reports/${lockedReportId}"]`)).toHaveCount(0);
    await expect(page.locator(`a[href="/reports/${oldReportId}"]`)).toHaveCount(0);
    await expect(mergedCard.getByRole('link', { name: '查看报告', exact: true })).toHaveAttribute('href', `/reports/${primaryReportId}`);
    await expect(mergedCard.getByRole('link', { name: '继续编辑', exact: true })).toHaveAttribute('href', `/reports/new?revise=${unlocked.revisionId}`);
    await expect(draftCard.getByRole('link', { name: '继续编辑', exact: true })).toHaveAttribute('href', `/reports/new?revise=${draft.revisionId}`);
    await expect(draftCard.getByRole('link', { name: '查看报告', exact: true })).toHaveCount(0);

    await mergedCard.getByText('学习解读（1）', { exact: true }).click();
    await expect(mergedCard.getByText(E2E.question, { exact: true })).toBeVisible();
    await expect(mergedCard.getByText(E2E.answer, { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main.shell#content')).toBeVisible();
    const overflow = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth - window.innerWidth,
      body: document.body.scrollWidth - window.innerWidth,
    }));
    expect(overflow.document).toBeLessThanOrEqual(0);
    expect(overflow.body).toBeLessThanOrEqual(0);
    const targets = await page.locator('.portfolio-search input, .portfolio-search button, [data-portfolio-item] .button').evaluateAll((elements) =>
      elements.filter((element) => {
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      }).map((element) => ({ text: element.textContent ?? element.getAttribute('aria-label'), height: element.getBoundingClientRect().height })),
    );
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((target) => target.height >= 44)).toBe(true);
  } finally {
    await deleteStudent(student.id);
    await deleteStudent(other.id);
  }
});
