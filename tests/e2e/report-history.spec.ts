import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, revokePilotAccess, sampleReport, seedReport } from './helpers';

test('旧报告即使与最新报告同分也不会错用最新报告的对比横幅', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    const third = { ...sampleReport(student.id), totalScore: 21, responses: [{ ...sampleReport(student.id).responses[0], score: 21 }] };
    const { data: revision, error: revisionError } = await adminClient().from('essay_revisions').insert({ essay_id: fixture.essayId, user_id: student.id, revision_number: 3, input: { content: '第三稿' } }).select().single();
    expect(revisionError).toBeNull();
    const { error } = await adminClient().from('reports').insert({ revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: 21, max_score: 30, guide_version: 'language-literature-2021', report: third });
    expect(error).toBeNull();

    await page.goto(`/reports/${fixture.oldReportId}`);
    await expect(page.getByRole('heading', { name: '21 / 30' })).toBeVisible();
    await expect(page.getByText(/比上一稿/)).toHaveCount(0);
  } finally {
    await deleteStudent(student.id);
  }
});

test('旧报告页可进入统一对话继续讨论且上下文标识准确', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    await page.goto(`/reports/${fixture.oldReportId}`);

    await page.getByRole('link', { name: '针对此报告提问' }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?report=${fixture.oldReportId}`));
    await expect(page.locator('.context-badge')).toContainText('《作品甲》与《作品乙》：孤独的呈现');
    await expect(page.locator('.context-badge')).toContainText('报告');
  } finally {
    await deleteStudent(student.id);
  }
});

test('撤销白名单后本人历史报告页面与 API 仍可读且无购买入口', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);
    await revokePilotAccess(student.id);
    const { data: grant, error: grantError } = await adminClient().from('pilot_access_grants')
      .select('status, revoked_at').eq('user_id', student.id).single();
    expect(grantError).toBeNull();
    expect(grant?.status).toBe('revoked');
    expect(grant?.revoked_at).toBeTruthy();

    await page.goto(`/reports/${fixture.reportId}`);
    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    await expect(page.getByText(/99 元|699 元|购买|套餐/)).toHaveCount(0);

    const api = await page.request.get(`/api/reports/${fixture.reportId}`);
    expect(api.status()).toBe(200);
    const body = await api.json();
    expect(body.report.id).toBe(fixture.reportId);
    expect(body.report.report.totalScore).toBe(24);
  } finally {
    await deleteStudent(student.id);
  }
});
