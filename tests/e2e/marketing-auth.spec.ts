import { expect, test } from '@playwright/test';

const EMAIL = 'student@example.com';
const PASSWORD = 'correct-horse-battery';
const ACCEPTED = '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。';

test('营销首页以机构试点为 CTA 并保留完整样例和免费答疑', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('都有依据');
  await expect(page.getByRole('link', { name: '申请机构试点', exact: true })).toHaveAttribute('href', 'mailto:samxiaolexora@outlook.com');
  await expect(page.getByRole('link', { name: '预约学校演示', exact: true })).toHaveAttribute('href', 'mailto:samxiaolexora@outlook.com');
  await expect(page.getByRole('link', { name: '机构试点', exact: true })).toHaveAttribute('href', 'mailto:samxiaolexora@outlook.com');
  await expect(page.getByRole('link', { name: '打开完整样例' })).toHaveAttribute('href', '/sample-report');
  await expect(page.getByRole('link', { name: '先试试免费答疑' })).toHaveAttribute('href', '/chat');
  const description = page.locator('.marketing-hero-description');
  for (const text of ['Paper 1', 'Paper 2', '通常 60 秒', '总评', '原文证据', '逐段建议', '机构试点']) {
    await expect(description).toContainText(text);
  }
  await expect(page.getByRole('link', { name: '登录', exact: true })).toHaveAttribute('href', '/login');
  await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '登录后保存你的学习轨迹' })).toHaveCount(0);
});

test('免费答疑 CTA 保留登录回跳，机构咨询使用既有客服邮箱', async ({ page }) => {
  await page.goto('/');
  await page.locator('.marketing-hero-actions').getByRole('link', { name: '先试试免费答疑' }).click();
  await expect(page).toHaveURL(/\/login\?auth=required&next=%2Fchat/);
  await expect(page.getByRole('heading', { name: '登录后保存你的学习轨迹' })).toBeVisible();
  await expect(page.getByText(/详细报告权限由机构为试点账号开通/)).toBeVisible();
});

test('未登录聊天深链跳独立登录页并保留完整回跳地址', async ({ page }) => {
  await page.goto('/chat?new=1');
  await expect(page).toHaveURL(/\/login\?auth=required&next=%2Fchat%3Fnew%3D1/);
  await expect(page.getByRole('heading', { name: '登录后保存你的学习轨迹' })).toBeVisible();
  await expect(page.getByLabel('邮箱')).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
});

test('邮箱校验后通过同源密码 API 登录，并携带安全回跳地址', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await page.route('**/api/auth/login', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, next: '/terms' }) });
  });
  await page.goto('/login?next=%2Fchat%3Fnew%3D1');
  const email = page.getByLabel('邮箱');
  await email.fill('invalid-email');
  await email.blur();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('请输入有效邮箱，例如 you@example.com。')).toBeVisible();
  await email.fill(EMAIL);
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/terms$/);
  expect(body).toEqual({ email: EMAIL, password: PASSWORD, next: '/chat?new=1' });
});

test('登录失败保留邮箱并清空密码', async ({ page }) => {
  await page.route('**/api/auth/login', (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_CREDENTIALS', message: '邮箱或密码不正确，请重试。' }),
  }));
  await page.goto('/login');
  await page.getByLabel('邮箱').fill(EMAIL);
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.status-error')).toContainText('邮箱或密码不正确');
  await expect(page.getByLabel('邮箱')).toHaveValue(EMAIL);
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('');
});

test('未验证邮箱可直接重发验证邮件', async ({ page }) => {
  await page.route('**/api/auth/login', (route) => route.fulfill({
    status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'EMAIL_NOT_CONFIRMED', message: '邮箱尚未验证，请先查收验证邮件。' }),
  }));
  let resendBody: Record<string, unknown> = {};
  await page.route('**/api/auth/resend-verification', async (route) => {
    resendBody = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, message: ACCEPTED }) });
  });
  await page.goto('/login?next=%2Freports%2F123');
  await page.getByLabel('邮箱').fill(EMAIL);
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: '重新发送验证邮件' }).click();
  await expect(page.getByRole('status')).toContainText(ACCEPTED);
  expect(resendBody.email).toBe(EMAIL);
  expect(resendBody.next).toBe('/reports/123');
  expect(resendBody.consent).toBeTruthy();
});

test('注册校验确认密码和条款，成功后用验证指引替代表单', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await page.route('**/api/auth/register', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, message: ACCEPTED }) });
  });
  await page.goto('/login?next=%2Freports%2Fnew');
  await page.getByRole('tab', { name: '注册' }).click();
  await page.getByLabel('邮箱').fill(EMAIL);
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD);
  await page.getByLabel('确认密码').fill(`${PASSWORD}x`);
  await page.getByRole('button', { name: '注册并发送验证邮件' }).click();
  await expect(page.getByText('两次输入的密码不一致。')).toBeVisible();
  await page.getByLabel('确认密码').fill(PASSWORD);
  await page.getByRole('button', { name: '注册并发送验证邮件' }).click();
  await expect(page.getByText('请先阅读并同意相关条款。')).toBeVisible();
  const panel = page.locator('.auth-panel');
  await expect(panel.getByRole('link', { name: '服务条款' })).toHaveAttribute('href', '/terms');
  await expect(panel.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy');
  await expect(panel.getByRole('link', { name: '退款规则' })).toHaveCount(0);
  await expect(panel.getByText(/详细报告权限由机构为试点账号开通/)).toBeVisible();
  await page.getByLabel(/我已阅读并同意/).check();
  await page.getByRole('button', { name: '注册并发送验证邮件' }).click();
  await expect(page.getByRole('status')).toContainText(ACCEPTED);
  await expect(page.getByRole('button', { name: '注册并发送验证邮件' })).toHaveCount(0);
  const steps = page.getByRole('list', { name: '注册后的验证步骤' });
  await expect(steps).toContainText('查收验证邮件并检查垃圾邮件');
  await expect(steps).toContainText('点击验证链接');
  await expect(steps).toContainText('验证后继续使用');
  await expect(page.getByRole('button', { name: '重新发送验证邮件' })).toBeVisible();
  await expect(page.getByRole('link', { name: '验证后继续' })).toHaveAttribute('href', '/reports/new');
  expect(body).toMatchObject({ email: EMAIL, password: PASSWORD, next: '/reports/new' });
  expect(body.consent).toBeTruthy();
});

test('找回密码和首次设置密码共用统一受理流程', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await page.route('**/api/auth/recovery', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, message: ACCEPTED }) });
  });
  await page.goto('/login?next=%2Fchat%3Fnew%3D1');
  await page.getByRole('button', { name: '忘记密码／首次设置密码' }).click();
  await page.getByLabel('邮箱').fill(EMAIL);
  await page.getByRole('button', { name: '发送恢复邮件' }).click();
  await expect(page.getByRole('status')).toContainText(ACCEPTED);
  expect(body).toEqual({ email: EMAIL, next: '/chat?new=1' });
});

test('重设密码校验确认输入并调用受 recovery 保护的 API', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await page.route('**/api/auth/password', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, next: '/login?auth=reset' }) });
  });
  await page.goto('/reset-password?next=%2Freports%2F123');
  await page.getByLabel('新密码', { exact: true }).fill(PASSWORD);
  await page.getByLabel('确认新密码').fill(`${PASSWORD}x`);
  await page.getByRole('button', { name: '保存新密码' }).click();
  await expect(page.getByText('两次输入的密码不一致。')).toBeVisible();
  await page.getByLabel('确认新密码').fill(PASSWORD);
  await page.getByRole('button', { name: '保存新密码' }).click();
  await expect(page).toHaveURL(/\/login\?auth=reset$/);
  expect(body).toEqual({ password: PASSWORD, next: '/reports/123' });
});

test('登录页内容不足一屏时页脚贴合视口底部', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: '登录后保存你的学习轨迹' })).toBeVisible();
  const footerBottom = await page.locator('.site-footer').evaluate((footer) => footer.getBoundingClientRect().bottom);
  expect(Math.abs(footerBottom - 1100)).toBeLessThanOrEqual(1);
});

test('营销首页和登录页在手机视口无横向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.goto('/login');
  await expect(page.getByLabel('邮箱')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
