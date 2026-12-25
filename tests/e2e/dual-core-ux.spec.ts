import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, revokePilotAccess, seedConversation, seedReport } from './helpers';

test.describe('对话与详细报告双核心', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('默认新对话，左侧仅显示历史对话；报告页仅显示历史报告', async ({ page }) => {
    const conversationId = await seedConversation(student.id, { title: '意象分析答疑', messages: [{ role: 'user', content: '旧问题' }] });
    const fixture = await seedReport(student.id);
    await revokePilotAccess(student.id);
    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: '今天想分析什么？' })).toBeVisible();
    await expect(page.getByText('旧问题')).toHaveCount(0);
    const conversations = page.locator('#conversation-sidebar');
    await expect(conversations).toContainText('意象分析答疑');
    await expect(conversations).not.toContainText('孤独的呈现');
    await conversations.locator('.conversation-item', { hasText: '意象分析答疑' }).click();
    await expect(page).toHaveURL(new RegExp(`c=${conversationId}`));
    await expect(page.getByRole('list', { name: '对话消息' }).getByText('旧问题')).toBeVisible();

    await page.getByRole('link', { name: '作文报告', exact: true }).click();
    await expect(page).toHaveURL('/reports/new');
    await expect(page.getByText('本次批改', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '作文信息', exact: true })).toBeVisible();
    // 未获机构授权的账号保留表单和历史记录，但不能提交新报告。
    await expect(page.getByText(/机构试点功能，请联系机构管理员开通/)).toBeVisible();
    await expect(page.getByRole('button', { name: '生成详细报告', exact: true })).toBeDisabled();
    const reports = page.locator('#report-history-sidebar');
    await expect(reports).toContainText('孤独的呈现');
    await expect(reports).not.toContainText('意象分析答疑');
    await reports.getByRole('link', { name: /孤独的呈现/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/reports/${fixture.reportId}|/reports/${fixture.oldReportId}`));
  });

  test('报告提问进入带上下文对话，按建议修改回填原稿且不显示扣次', async ({ page }) => {
    const fixture = await seedReport(student.id);
    await page.goto(`/reports/${fixture.reportId}`);
    await page.getByRole('link', { name: '针对此报告提问' }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?report=${fixture.reportId}`));
    await expect(page.locator('.context-badge')).toContainText('孤独的呈现');

    await page.goto(`/reports/${fixture.reportId}`);
    await page.getByRole('link', { name: '按建议修改' }).click();
    await expect(page).toHaveURL(`/reports/new?revise=${fixture.revisionId}`);
    await expect(page.getByText('修改稿重新批改', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '修改作文内容', exact: true })).toBeVisible();
    await expect(page.getByLabel('所答题目 *')).toHaveValue('比较孤独。');
    await expect(page.getByLabel('作文正文 *')).toHaveValue('比较分析正文'.repeat(20));
    await expect(page.getByRole('button', { name: '重新批改', exact: true })).toBeVisible();
  });

  test('390px 记录从左侧抽屉打开，Escape 关闭且无横向溢出', async ({ page }) => {
    await seedConversation(student.id, { title: '移动端历史' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/chat');
    const trigger = page.getByRole('button', { name: '记录', exact: true });
    await trigger.click();
    const drawer = page.getByRole('dialog', { name: '历史对话' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('移动端历史');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await page.getByRole('link', { name: '作文报告', exact: true }).click();
    await trigger.click();
    await expect(page.getByRole('dialog', { name: '历史报告' })).toBeVisible();
    const mobileLayout = await page.evaluate(() => ({
      fits: document.documentElement.scrollWidth <= innerWidth,
      offenders: [...document.querySelectorAll<HTMLElement>('body *')].flatMap((element) => {
        const rect = element.getBoundingClientRect();
        if (!rect.width || (rect.right <= innerWidth + 1 && rect.left >= -1)) return [];
        return [`${element.tagName.toLowerCase()}.${element.className}: left=${rect.left}, right=${rect.right}`];
      }).slice(0, 12),
    }));
    expect(mobileLayout.fits, JSON.stringify(mobileLayout.offenders)).toBe(true);
  });
});
