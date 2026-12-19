import { expect, test } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleGradingInput, sampleReport as publicSampleReport } from '@/lib/sample-report';
import {
  adminClient,
  bindReportCredit,
  createStudent,
  deleteStudent,
  grantReportCredits,
  login,
  seedReport,
} from './helpers';

// 每个测试进程使用独立的文档保留网段来源，避免重跑时共享登录限流桶。
const testSourceIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
test.use({ extraHTTPHeaders: { 'x-forwarded-for': testSourceIp } });

interface ReflectionRequestBody {
  contextObject: { type: 'report'; id: string };
  reflection: { responseIndex: number; anchorId?: string };
  content: string;
  clientRequestId: string;
  conversationId?: string;
}

function chatPayload(message: string, sequence: number) {
  const suffix = String(sequence).padStart(12, '0');
  return {
    conversationId: '11111111-2222-4333-8444-555555555555',
    userMessageId: `aaaaaaaa-0000-4000-8000-${suffix}`,
    assistantMessageId: `bbbbbbbb-0000-4000-8000-${suffix}`,
    replayed: false,
    warning: null,
    message,
    decision: { kind: 'reply', message },
  };
}

function paper1Fixture(userId: string): { input: GradingInput; report: GradingReport } {
  if (sampleGradingInput.assessmentType !== 'paper1') throw new Error('样例类型错误');
  const firstInput = sampleGradingInput.responses[0];
  const firstBreak = firstInput.content.indexOf('\n\n');
  const secondContent = `第二篇应答从不同角度开篇，先界定归乡经验中的空间与心理距离。${firstInput.content.slice(firstBreak)}`;
  const secondSource = '第二篇原文写潮声穿过空屋，叙述者在旧阶前停下，远处渡船没有返航。';
  const input: GradingInput = {
    course: 'language_literature', level: 'HL', assessmentType: 'paper1',
    responses: [
      firstInput,
      { ...firstInput, sourceText: secondSource, guidingQuestion: '第二篇引导题如何分析叙述视角？', content: secondContent },
    ],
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

async function seedPaper1(userId: string) {
  await grantReportCredits(userId, 1);
  const { input, report } = paper1Fixture(userId);
  const admin = adminClient();
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: userId, course: 'language_literature', level: 'HL', assessment_type: 'paper1', title: '学生解读双应答报告',
  }).select('id').single();
  expect(essayError).toBeNull();
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay!.id, user_id: userId, revision_number: 1, input, origin: 'submitted',
  }).select('id').single();
  expect(revisionError).toBeNull();
  const { data: seeded, error: reportError } = await admin.from('reports').insert({
    revision_id: revision!.id, user_id: userId, status: 'complete', total_score: 30, max_score: 40,
    guide_version: 'language-literature-2021', report, model: 'fixture',
  }).select('id').single();
  expect(reportError).toBeNull();
  await bindReportCredit(userId, seeded!.id);
  return { reportId: seeded!.id as string, revisionId: revision!.id as string, input, report };
}

test('锚点解读失败后保留草稿并复用请求标识，成功立即显示完整问答', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const { reportId } = await seedPaper1(student.id);
    const requests: ReflectionRequestBody[] = [];
    const acceptHeaders: Array<string | undefined> = [];
    let attempts = 0;
    await page.route('**/api/chat', async (route) => {
      attempts += 1;
      requests.push(route.request().postDataJSON() as ReflectionRequestBody);
      acceptHeaders.push(route.request().headers().accept);
      if (attempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: '解读服务暂时不可用，请稍后重试。' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(chatPayload('你注意到了意象与归乡经验的联系。哪一处细节最能支持这个判断？', attempts)),
      });
    });

    await page.goto(`/reports/${reportId}`);
    await page.getByRole('button', { name: '标准 A 评分证据', exact: true }).click();
    const panel = page.getByRole('region', { name: '学生解读' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('应答 1');
    await expect(panel).toContainText('标准 A');
    const input = panel.getByLabel('写下我的解读');
    await expect(input).toHaveAttribute('minlength', '2');
    await expect(input).toHaveAttribute('maxlength', '1000');
    await expect(input).toHaveAttribute('placeholder', /先写你的判断，AI 会回应并追问，不会代写/);
    const question = '我认为改道的河流象征归乡者无法重返过去，这个判断是否成立？';
    await input.fill(question);
    const submit = panel.getByRole('button', { name: '提交解读', exact: true });
    await submit.evaluate((element) => {
      element.click();
      element.click();
    });

    const alert = panel.getByRole('alert');
    await expect(alert).toContainText('解读服务暂时不可用，请稍后重试。');
    await expect(input).toHaveValue(question);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      contextObject: { type: 'report', id: reportId },
      reflection: { responseIndex: 0, anchorId: 'evidence:0:A:0' },
      content: question,
      clientRequestId: expect.any(String),
    });

    await submit.click();
    await expect(panel.getByText(question, { exact: true })).toBeVisible();
    await expect(panel.getByText('你注意到了意象与归乡经验的联系。哪一处细节最能支持这个判断？', { exact: true })).toBeVisible();
    await expect(input).toHaveValue('');
    await expect(alert).toHaveCount(0);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(acceptHeaders).toEqual(['application/json', 'application/json']);
  } finally {
    await deleteStudent(student.id);
  }
});

test('HL 两篇应答复用同一会话但历史与请求目标互不串线', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const { reportId } = await seedPaper1(student.id);
    const requests: ReflectionRequestBody[] = [];
    const firstQuestion = '第一篇整体判断：河流意象是否已经足以支撑归乡主题？';
    const secondQuestion = '第二篇整体判断：潮声与空屋如何共同建构疏离感？';
    const firstAnswer = '第一篇回答：还需要解释改道这一细节如何改变人物与故乡的关系。';
    const secondAnswer = '第二篇回答：请进一步说明声音细节怎样引导读者理解人物处境。';
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as ReflectionRequestBody;
      requests.push(body);
      const answer = body.reflection.responseIndex === 0 ? firstAnswer : secondAnswer;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(chatPayload(answer, requests.length)),
      });
    });

    await page.goto(`/reports/${reportId}`);
    const panel = page.getByRole('region', { name: '学生解读' });
    const input = panel.getByLabel('写下我的解读');
    const submit = panel.getByRole('button', { name: '提交解读', exact: true });
    await expect(panel).toContainText('当前应答整体');
    await input.fill(firstQuestion);
    await submit.click();
    await expect(panel.getByText(firstAnswer, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await expect(panel).toContainText('应答 2');
    await expect(panel.getByText(firstQuestion, { exact: true })).toHaveCount(0);
    await input.fill(secondQuestion);
    await submit.click();
    await expect(panel.getByText(secondAnswer, { exact: true })).toBeVisible();
    await expect(panel.getByText(firstAnswer, { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: '应答 1', exact: true }).click();
    await expect(panel.getByText(firstQuestion, { exact: true })).toBeVisible();
    await expect(panel.getByText(firstAnswer, { exact: true })).toBeVisible();
    await expect(panel.getByText(secondQuestion, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '应答 2', exact: true }).click();
    await expect(panel.getByText(secondQuestion, { exact: true })).toBeVisible();

    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({
      contextObject: { type: 'report', id: reportId },
      reflection: { responseIndex: 0 },
      content: firstQuestion,
      clientRequestId: expect.any(String),
    });
    expect(requests[1]).toEqual({
      contextObject: { type: 'report', id: reportId },
      reflection: { responseIndex: 1 },
      content: secondQuestion,
      clientRequestId: expect.any(String),
      conversationId: '11111111-2222-4333-8444-555555555555',
    });
    expect(requests[1].clientRequestId).not.toBe(requests[0].clientRequestId);
  } finally {
    await deleteStudent(student.id);
  }
});

test('首次加载与刷新只恢复合法成对历史并保留真实答复时间', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const { reportId } = await seedPaper1(student.id);
    const admin = adminClient();
    const { data: conversation, error: conversationError } = await admin.from('conversations').insert({
      user_id: student.id,
      title: '报告解读历史',
      context: { currentObject: { type: 'report', id: reportId }, pendingConfirmation: null, pendingScope: null },
    }).select('id').single();
    expect(conversationError).toBeNull();
    const question = '合法问题：我对河流意象的解释是否需要补充读者反应？';
    const answer = '合法回答：是的，请指出意象如何让读者理解归乡者的心理变化。';
    const questionTime = '2026-12-02T03:04:04.000Z';
    const answerTime = '2026-12-02T03:04:05.000Z';
    const { data: legalUser, error: legalUserError } = await admin.from('messages').insert({
      conversation_id: conversation!.id, user_id: student.id, role: 'user', content: question, kind: 'question',
      citations: [], created_at: questionTime,
      structured_content: {
        contextObject: { type: 'report', id: reportId },
        reflection: { responseIndex: 0, anchorId: 'evidence:0:A:0' },
      },
    }).select('id').single();
    expect(legalUserError).toBeNull();
    const { error: legalAssistantError } = await admin.from('messages').insert({
      conversation_id: conversation!.id, user_id: student.id, role: 'assistant', content: answer, kind: 'answer',
      citations: [], created_at: answerTime,
      structured_content: {
        reflection: { reportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: legalUser!.id },
      },
    });
    expect(legalAssistantError).toBeNull();

    const { data: forgedUser, error: forgedUserError } = await admin.from('messages').insert({
      conversation_id: conversation!.id, user_id: student.id, role: 'user', content: '伪造元数据的问题不得恢复', kind: 'question',
      citations: [], created_at: '2026-12-02T03:05:04.000Z',
      structured_content: {
        contextObject: { type: 'report', id: reportId }, reflection: { responseIndex: 0, anchorId: 'evidence:0:A:0' },
      },
    }).select('id').single();
    expect(forgedUserError).toBeNull();
    const { error: forgedAssistantError } = await admin.from('messages').insert({
      conversation_id: conversation!.id, user_id: student.id, role: 'assistant', content: '伪造元数据的回答不得恢复', kind: 'answer',
      citations: [], created_at: '2026-12-02T03:05:05.000Z',
      structured_content: {
        reflection: { reportId, responseIndex: 0, anchorId: null, userMessageId: forgedUser!.id },
      },
    });
    expect(forgedAssistantError).toBeNull();
    const { error: orphanError } = await admin.from('messages').insert({
      conversation_id: conversation!.id, user_id: student.id, role: 'assistant', content: '孤儿回答不得恢复', kind: 'answer',
      citations: [], created_at: '2026-12-02T03:06:05.000Z',
      structured_content: {
        reflection: { reportId, responseIndex: 0, anchorId: null, userMessageId: crypto.randomUUID() },
      },
    });
    expect(orphanError).toBeNull();

    for (let load = 0; load < 2; load += 1) {
      await page.goto(`/reports/${reportId}`);
      const panel = page.getByRole('region', { name: '学生解读' });
      await expect(panel.getByText(question, { exact: true })).toBeVisible();
      await expect(panel.getByText(answer, { exact: true })).toBeVisible();
      const timestamp = panel.locator('time');
      await expect(timestamp).toBeVisible();
      expect(Date.parse(await timestamp.getAttribute('datetime') ?? '')).toBe(Date.parse(answerTime));
      await expect(panel.getByText(/伪造元数据|孤儿回答/)).toHaveCount(0);
    }
  } finally {
    await deleteStudent(student.id);
  }
});

test('Paper 1 显示学生解读，Paper 2 与公开样例不显示', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const paper1 = await seedPaper1(student.id);
    await page.goto(`/reports/${paper1.reportId}`);
    await expect(page.getByRole('region', { name: '学生解读' })).toBeVisible();

    const paper2 = await seedReport(student.id);
    await page.goto(`/reports/${paper2.reportId}`);
    await expect(page.locator('.report-workspace')).toBeVisible();
    await expect(page.getByRole('region', { name: '学生解读' })).toHaveCount(0);

    await page.goto('/sample-report');
    await expect(page.locator('.report-workspace')).toBeVisible();
    await expect(page.getByRole('region', { name: '学生解读' })).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});

test('390px 下错误提示不造成横向溢出且输入与提交目标至少 44px', async ({ page }) => {
  const student = await createStudent();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await login(page, student.email, student.password);
    const { reportId } = await seedPaper1(student.id);
    await page.route('**/api/chat', async (route) => {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({}) });
    });
    await page.goto(`/reports/${reportId}`);
    const panel = page.getByRole('region', { name: '学生解读' });
    const input = panel.getByLabel('写下我的解读');
    const submit = panel.getByRole('button', { name: '提交解读', exact: true });
    await input.fill('移动端判断：改道的河流让归乡者意识到记忆无法复原。');
    await submit.click();
    await expect(panel.getByRole('alert')).toContainText('暂时无法提交，请检查网络后重试；你的草稿已保留。');

    const sizes = await panel.locator('textarea, button[type="submit"]').evaluateAll((elements) => (
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })
    ));
    expect(sizes).toHaveLength(2);
    for (const size of sizes) {
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  } finally {
    await deleteStudent(student.id);
  }
});

test('旧报告缺少有效应答输入时显示真实降级说明且不伪造提交入口', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const { reportId, revisionId } = await seedPaper1(student.id);
    const { error } = await adminClient().from('essay_revisions').update({
      input: { content: '旧版正文，没有可用于定位的 Paper 1 应答字段。' },
    }).eq('id', revisionId);
    expect(error).toBeNull();
    await page.goto(`/reports/${reportId}`);
    const panel = page.getByRole('region', { name: '学生解读' });
    await expect(panel).toContainText('这份旧报告未保存可用于解读的应答内容。');
    await expect(panel.getByLabel('写下我的解读')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '提交解读', exact: true })).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});
