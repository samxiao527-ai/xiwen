import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, sampleReport, seedReport } from './helpers';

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

test('未核销的报告页面与 API 均锁定，不泄露分数与内容', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const admin = adminClient();
    const { data: essay } = await admin.from('essays').insert({ user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '未解锁作文' }).select().single();
    const { data: revision } = await admin.from('essay_revisions').insert({ essay_id: essay!.id, user_id: student.id, revision_number: 1, input: { content: '正文'.repeat(50) } }).select().single();
    const { data: locked } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: student.id, status: 'complete', total_score: 27, max_score: 30,
      guide_version: 'language-literature-2021', report: sampleReport(student.id),
    }).select().single();

    await page.goto(`/reports/${locked!.id}`);
    await expect(page.getByRole('heading', { name: '这份报告还未解锁' })).toBeVisible();
    await expect(page.getByText('27 / 30')).toHaveCount(0);
    await expect(page.getByText(/99 元/)).toBeVisible();

    const api = await page.request.get(`/api/reports/${locked!.id}`);
    expect(api.status()).toBe(402);
    const body = await api.json();
    expect(JSON.stringify(body)).not.toContain('27');
  } finally {
    await deleteStudent(student.id);
  }
});
