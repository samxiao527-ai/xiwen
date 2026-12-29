import { expect, test } from '@playwright/test';

const EMAIL = 'student@example.com';
const PASSWORD = 'correct-horse-battery';
const ACCEPTED = '如果该邮箱可以接收邮件，我们已发送操作指引，请查收。';

test('营销首页主操作是机构试点，登录只在右上角导航', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('都有依据');
  const heroActions = page.locator('.marketing-hero-actions');
  await expect(heroActions.getByRole('link')).toHaveCount(1);
  await expect(heroActions.getByRole('link', { name: '机构试点', exact: true })).toHaveAttribute('href', 'mailto:samxiaolexora@outlook.com');
  await expect(heroActions).not.toContainText('登录');
  const loginLinks = page.getByRole('link', { name: '登录', exact: true });
  await expect(loginLinks).toHaveCount(1);
  await expect(loginLinks).toHaveAttribute('href', '/login');
  await expect(page.locator('.marketing-nav').getByRole('link', { name: '登录', exact: true })).toHaveCount(1);
  await expect(page.locator('.marketing-hero').getByRole('link', { name: '登录', exact: true })).toHaveCount(0);
  for (const name of ['申请机构试点', '预约学校演示', '打开完整样例', '先试试免费答疑', '进入工作台']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(1);
  await expect(page.locator('a[href="/chat"]')).toHaveCount(0);
  await expect(page.locator('a[href="/sample-report"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('免费答疑');
  const description = page.locator('.marketing-hero-description');
  for (const text of ['Paper 1', 'Paper 2', '通常 60 秒', '总评', '原文证据', '逐段建议', '机构试点']) {
    await expect(description).toContainText(text);
  }
  const capabilities = page.locator('#capabilities');
  await expect(capabilities).toContainText('学习答疑');
  await expect(capabilities).toContainText('付费服务。登录后围绕课程资料和你的稿件提问');
  await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
  await expect(page.locator('.login-brand')).toHaveCount(0);
});

test('右上角登录入口进入极简登录页：品牌介绍 + 邮箱密码', async ({ page }) => {
  await page.goto('/');
  await page.locator('.marketing-nav').getByRole('link', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.locator('.login-brand')).toContainText('为 IB 中文 A 语言与文学 Paper 1 / Paper 2 提供 AI 批改、原文证据与修改建议。');
  await expect(page.getByRole('tab', { name: '登录' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('邮箱')).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '忘记密码', exact: true })).toBeVisible();
  for (const oldCopy of [
    '登录后保存你的学习轨迹',
    '个人学习档案',
    '详细报告权限由机构为试点账号开通',
    '答疑为付费服务',
    '输入邮箱和密码，继续你的学习。',
    '密码只用于安全认证，不会保存在浏览器存储中。',
  ]) {
    await expect(page.locator('body')).not.toContainText(oldCopy);
  }
  const footer = page.locator('.login-footer');
  await expect(footer).toContainText('© 2026 北京析文科技有限公司');
  await expect(footer.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy');
  await expect(footer.getByRole('link', { name: '服务条款' })).toHaveAttribute('href', '/terms');
});

test('未登录聊天深链跳独立登录页并保留完整回跳地址', async ({ page }) => {
  await page.goto('/chat?new=1');
  await expect(page).toHaveURL(/\/login\?auth=required&next=%2Fchat%3Fnew%3D1/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.getByRole('tab', { name: '登录' })).toHaveAttribute('aria-selected', 'true');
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
  await expect(page.getByLabel(/我已阅读并同意/)).not.toBeChecked();
  await expect(page.getByRole('link', { name: '数据训练条款' })).toHaveAttribute('href', '/terms/training');
  await page.getByLabel(/我已阅读并同意/).check();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/terms$/);
  expect(body).toEqual({ email: EMAIL, password: PASSWORD, next: '/chat?new=1', trainingConsent: expect.any(String) });
});

test('未勾选数据训练条款时登录被拒并提示，勾选后可重试', async ({ page }) => {
  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/api/auth/login', async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'CONSENT_REQUIRED', message: '请先阅读并勾选同意《数据训练条款》，再登录。' }) });
    } else {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, next: '/chat' }) });
    }
  });
  await page.goto('/login');
  await page.getByLabel('邮箱').fill(EMAIL);
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('#login-consent-error')).toContainText('请先阅读并勾选同意《数据训练条款》，再登录。');
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue(PASSWORD);
  await expect(page.getByLabel(/我已阅读并同意/)).toHaveAttribute('aria-invalid', 'true');
  expect(bodies[0]).toEqual({ email: EMAIL, password: PASSWORD, next: '/chat' });
  await page.getByLabel(/我已阅读并同意/).check();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/chat$/);
  expect(bodies[1]).toMatchObject({ email: EMAIL, password: PASSWORD, trainingConsent: expect.any(String) });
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
  await page.getByLabel(/我已阅读并同意/).check();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: '重新发送验证邮件' }).click();
  await expect(page.getByRole('status')).toContainText(ACCEPTED);
  expect(resendBody.email).toBe(EMAIL);
  expect(resendBody.next).toBe('/reports/123');
  expect(resendBody.consent).toBeTruthy();
  expect(resendBody.trainingConsent).toBeTruthy();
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
  await expect(panel.getByRole('link', { name: '数据训练条款' })).toHaveAttribute('href', '/terms/training');
  await expect(panel.getByRole('link', { name: '退款规则' })).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: '注册' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel).not.toContainText('详细报告权限由机构为试点账号开通');
  await expect(panel).not.toContainText('答疑为付费服务');
  await expect(panel).not.toContainText('个人学习档案');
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
  expect(body.trainingConsent).toBeTruthy();
});

test('找回密码和首次设置密码共用统一受理流程', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await page.route('**/api/auth/recovery', async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, message: ACCEPTED }) });
  });
  await page.goto('/login?next=%2Fchat%3Fnew%3D1');
  await page.getByRole('button', { name: '忘记密码' }).click();
  await expect(page.getByRole('heading', { name: '找回密码' })).toBeVisible();
  await expect(page.getByRole('button', { name: '返回登录' })).toBeVisible();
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
  await expect(page.getByRole('link', { name: '数据训练条款' })).toHaveAttribute('href', '/terms/training');
  await page.getByLabel(/我已阅读并同意/).check();
  await page.getByRole('button', { name: '保存新密码' }).click();
  await expect(page).toHaveURL(/\/login\?auth=reset$/);
  expect(body).toEqual({ password: PASSWORD, next: '/reports/123', trainingConsent: expect.any(String) });
});

test('登录页内容不足一屏时底部信息贴合视口底部', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  const footerBottom = await page.locator('.login-footer').evaluate((footer) => footer.getBoundingClientRect().bottom);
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
