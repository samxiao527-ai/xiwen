import { expect, test } from '@playwright/test';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { sampleReport as paper1Sample } from '@/lib/sample-report';
import {
  adminClient, bindReportCredit, createStudent, deleteStudent, grantReportCredits, login, sampleReport,
} from './helpers';

async function insertRevision(essayId: string, userId: string, revisionNumber: number, input: GradingInput) {
  const { data, error } = await adminClient().from('essay_revisions').insert({
    essay_id: essayId, user_id: userId, revision_number: revisionNumber, input,
  }).select().single();
  expect(error).toBeNull();
  return data!.id as string;
}

async function insertReport(revisionId: string, userId: string, report: GradingReport, createdAt: string) {
  const { data, error } = await adminClient().from('reports').insert({
    revision_id: revisionId, user_id: userId, status: 'complete',
    total_score: report.totalScore, max_score: report.maxScore,
    guide_version: 'language-literature-2021', report, created_at: createdAt,
  }).select().single();
  expect(error).toBeNull();
  return data!.id as string;
}

function hlReport(userId: string, previous = false): GradingReport {
  const responseOrder = previous ? [0, 1] : [1, 0];
  const criterionOrder = previous ? ['C', 'A', 'D', 'B'] : ['D', 'B', 'A', 'C'];
  const responses = responseOrder.map((responseIndex) => {
    const criteria = structuredClone(paper1Sample.responses[0].criteria).map((criterion) => ({
      ...criterion, score: criterion.criterion === 'A' ? (responseIndex === 0 ? (previous ? 3 : 5) : 4) : 4, maxScore: 5,
    }));
    const byCriterion = new Map(criteria.map((criterion) => [criterion.criterion, criterion]));
    return {
      responseIndex,
      score: criteria.reduce((sum, criterion) => sum + criterion.score, 0),
      maxScore: 20,
      criteria: criterionOrder.map((criterion) => byCriterion.get(criterion as 'A' | 'B' | 'C' | 'D')!),
    };
  });
  return {
    ...structuredClone(paper1Sample), userId, level: 'HL', maxScore: 40,
    totalScore: responses.reduce((sum, response) => sum + response.score, 0), responses,
  };
}

test('locked 旧报告的唯一分数和正文标记不进入当前报告 HTML 或 API JSON', async ({ page }) => {
  const student = await createStudent();
  const marker = `LOCKED_OLD_BODY_${crypto.randomUUID()}`;
  try {
    await login(page, student.email, student.password);
    const admin = adminClient();
    const { data: essay } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '安全版本对照',
    }).select().single();
    const previousInput: GradingInput = {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '旧题目',
      works: ['作品甲', '作品乙'], content: `${marker}，${'旧正文'.repeat(20)}`,
    };
    const currentInput: GradingInput = { ...previousInput, question: '当前题目', content: '当前正文'.repeat(20) };
    const previousRevision = await insertRevision(essay!.id, student.id, 1, previousInput);
    const currentRevision = await insertRevision(essay!.id, student.id, 2, currentInput);
    const oldReport = { ...sampleReport(student.id), totalScore: 29, nextTime: marker };
    const oldReportId = await insertReport(previousRevision, student.id, oldReport, '2026-01-01T00:00:00.000Z');
    const currentReportId = await insertReport(currentRevision, student.id, sampleReport(student.id), '2026-01-02T00:00:00.000Z');
    await grantReportCredits(student.id, 1);
    await bindReportCredit(student.id, currentReportId);

    await page.goto(`/reports/${currentReportId}`);
    await expect(page.getByRole('heading', { name: '安全版本对照' })).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain(marker);
    expect(html).not.toContain('29 / 30');
    expect(html).not.toContain('比上一稿');

    const response = await page.request.get(`/api/reports/${currentReportId}`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.report.history.map((item: { id: string }) => item.id)).toEqual([currentReportId]);
    expect(body.report.comparison).toBeNull();
    expect(JSON.stringify(body)).not.toContain(marker);
    expect(JSON.stringify(body)).not.toContain(oldReportId);
    expect(JSON.stringify(body)).not.toContain('"totalScore":29');
  } finally {
    await deleteStudent(student.id);
  }
});

test('已解锁 HL previous 按应答与标准并列，材料变化仅警告且分差使用同一报告', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const admin = adminClient();
    const { data: essay } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'HL', assessment_type: 'paper1', title: 'HL 版本对照',
    }).select().single();
    const previousInput: GradingInput = {
      course: 'language_literature', level: 'HL', assessmentType: 'paper1',
      responses: [
        { sourceText: '上一份零号材料原文，足够长。', guidingQuestion: '上一份零号题', content: '上一份零首段，内容足够长。\n上一份零第二段，内容足够长。' },
        { sourceText: '上一份一号材料原文，足够长。', guidingQuestion: '上一份一号题', content: '上一份一第一段，内容足够长。\n上一份一第二段，内容足够长。' },
      ],
    };
    const currentInput: GradingInput = {
      course: 'language_literature', level: 'HL', assessmentType: 'paper1',
      responses: [
        { sourceText: '当前零号材料原文，足够长。', guidingQuestion: '当前零号题', content: '当前零首段，内容足够长。\n\n当前零第二段，内容足够长。\n当前零新增第三段，内容足够长。' },
        { sourceText: '当前一号材料原文，足够长。', guidingQuestion: '当前一号题', content: '当前一唯一段，内容足够长，并且用于验证应答对齐。' },
      ],
    };
    const previousRevision = await insertRevision(essay!.id, student.id, 1, previousInput);
    const currentRevision = await insertRevision(essay!.id, student.id, 2, currentInput);
    const previous = hlReport(student.id, true);
    const current = hlReport(student.id);
    const previousReportId = await insertReport(previousRevision, student.id, previous, '2026-01-01T00:00:00.000Z');
    const currentReportId = await insertReport(currentRevision, student.id, current, '2026-01-02T00:00:00.000Z');
    await grantReportCredits(student.id, 2);
    await bindReportCredit(student.id, previousReportId);
    await bindReportCredit(student.id, currentReportId);

    await page.goto(`/reports/${currentReportId}`);
    const comparison = page.locator('.version-comparison');
    await expect(comparison).toBeVisible();
    await expect(comparison).toContainText('材料已变化，仅并列参考');
    await expect(comparison).toContainText('两版 AI 非官方评估结果');
    const response0 = comparison.locator('[data-comparison-response="0"]');
    const response1 = comparison.locator('[data-comparison-response="1"]');
    await expect(response0).toContainText('当前零新增第三段');
    await expect(response0).toContainText('上一份零首段');
    await expect(response0).toContainText('此版无对应段落');
    await expect(response0).not.toContainText('当前一唯一段');
    await expect(response1).toContainText('当前一唯一段');
    await expect(response1).toContainText('上一份一第二段');
    const criterionA = response0.locator('tr[data-criterion="A"]');
    await expect(criterionA).toContainText('5 / 5');
    await expect(criterionA).toContainText('3 / 5');
    await expect(criterionA).toContainText('+2');
    await expect(page.getByText('比上一稿 +2 分', { exact: true })).toBeVisible();
    await expect(comparison).not.toContainText('已解决');
    await expect(comparison).not.toContainText(/因为.*修改|修改.*导致/);

    const response = await page.request.get(`/api/reports/${currentReportId}`);
    const body = await response.json();
    expect(body.report.comparison.previousReportId).toBe(previousReportId);
    expect(body.report.comparison.previousRevisionNumber).toBe(1);
    expect(body.report.comparison.previous.gradingInput).toEqual(previousInput);
  } finally {
    await deleteStudent(student.id);
  }
});
