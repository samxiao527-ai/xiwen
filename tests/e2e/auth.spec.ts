import { expect, test } from '@playwright/test';

test('未登录访问受保护页面会回到独立登录页', async ({ page }) => {
  await page.goto('/ask');
  await expect(page).toHaveURL(/\/login\?auth=required/);
  await expect(page.getByRole('heading', { name: '登录后保存你的学习轨迹' })).toBeVisible();
  await expect(page.getByLabel('邮箱')).toBeVisible();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
});

test('未登录 API 返回可处理的 401 JSON 而不是登录页重定向', async ({ request }) => {
  const response = await request.post('/api/chat', {
    data: { content: '你好', clientRequestId: crypto.randomUUID() },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(401);
  expect(response.headers()['content-type']).toContain('application/json');
  await expect(response.json()).resolves.toEqual({ error: '请先登录' });
});

test('邮箱密码登录建立本人会话并可退出', async ({ page }) => {
  const { createStudent, deleteStudent, login } = await import('./helpers');
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    await expect(page).toHaveURL('http://127.0.0.1:3000/chat');
    await page.getByRole('button', { name: '账户菜单' }).click();
    await expect(page.getByText(student.email)).toBeVisible();
    await page.getByRole('button', { name: '退出' }).click();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  } finally {
    await deleteStudent(student.id);
  }
});

test('隐私政策公开可访问并写清真实数据流、供应商与删除渠道', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: '隐私政策' })).toBeVisible();
  // 数据流：账号、作文、报告、对话、附件、学习记忆、用量的实际用途与保存期限
  await expect(page.getByRole('cell', { name: '作文与修订（含草稿）' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '对话与消息' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '支付记录' })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: '历史订单记录（如有）' })).toBeVisible();
  await expect(page.getByText(/账号邮箱、作文与改写记录、报告，以及历史订单记录（如有）/)).toBeVisible();
  await expect(page.getByText(/导出文件不包含免费答疑或报告追问的对话与消息/)).toBeVisible();
  await expect(page.getByText(/改写记录与对话数据/)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '机构试点账号与权限' })).toBeVisible();
  // 模型/OCR/云服务供应商
  await expect(page.getByText('DeepSeek', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('硅基流动').first()).toBeVisible();
  await expect(page.getByText('Supabase').first()).toBeVisible();
  await expect(page.getByText('Vercel').first()).toBeVisible();
  // AI 边界、未成年人、客服与删除渠道
  await expect(page.getByText('不能替代教师的最终评价')).toBeVisible();
  await expect(page.getByText('监护人').first()).toBeVisible();
  await expect(page.getByRole('link', { name: '注销账号' })).toBeVisible();
});

test('服务条款写明 AI 与未成年人边界、不代写与学术诚信', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: '服务条款' })).toBeVisible();
  await expect(page.getByText('不代写').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: '学术诚信与使用边界' })).toBeVisible();
  await expect(page.getByText('不能替代教师的最终评价')).toBeVisible();
  await expect(page.getByText('监护人').first()).toBeVisible();
  await expect(page.getByText(/版本：\d{4}-\d{2}-\d{2}/)).toBeVisible();
});

test('首页页脚提供服务条款和隐私政策入口', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('.lex-footer');
  await expect(footer.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy');
  await expect(footer.getByRole('link', { name: '服务条款' })).toHaveAttribute('href', '/terms');
  await expect(footer.getByRole('link', { name: '退款规则' })).toHaveCount(0);
});

test('旧 magic link 明确失效且不会建立会话', async ({ page }) => {
  await page.goto('/auth/confirm?token_hash=obsolete&type=magiclink');
  await expect(page).toHaveURL(/\/login\?auth=invalid/);
  await expect(page.getByText('验证链接无效或已过期，请使用邮箱和密码登录，或重新发送邮件。')).toBeVisible();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
});

test('既有用户看到新版本同意条且无退款入口，重新同意后更新记录', async ({ page }) => {
  const { createStudent, deleteStudent, login, adminClient } = await import('./helpers');
  const { CURRENT_TERMS_VERSION } = await import('../../src/lib/account/terms');
  const student = await createStudent();
  const oldConsentedAt = '2026-12-06T00:00:00.000Z';
  try {
    const admin = adminClient();
    const { error: consentSeedError } = await admin.from('consent_records').insert({
      user_id: student.id,
      terms_version: '2026-12-06',
      consented_at: oldConsentedAt,
      updated_at: oldConsentedAt,
    });
    expect(consentSeedError).toBeNull();

    await login(page, student.email, student.password);
    const gate = page.locator('.consent-gate');
    await expect(gate).toBeVisible();
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-22');
    await expect(gate).toContainText(`条款已更新（版本 ${CURRENT_TERMS_VERSION}）`);
    await expect(gate.getByRole('link', { name: '隐私政策' })).toHaveAttribute('href', '/privacy');
    await expect(gate.getByRole('link', { name: '退款规则' })).toHaveCount(0);
    await expect(gate.locator('a[href="/refunds"]')).toHaveCount(0);
    // 提示条位于主内容区顶部，不再挤在顶部导航与工作区之间；折叠按钮留在侧边栏头部。
    await expect(page.locator('.chat-main > .consent-gate')).toBeVisible();
    await expect(page.locator('.chat-body > .conversation-sidebar .chat-sidebar-topbar button')).toBeVisible();
    await expect(gate.getByRole('button', { name: '关闭条款更新提示' })).toBeVisible();
    await gate.getByRole('button', { name: '我已阅读并同意' }).click();
    await expect(gate).toBeHidden();

    const { data } = await admin.from('consent_records').select('terms_version, consented_at').eq('user_id', student.id).single();
    expect(data?.terms_version).toBe(CURRENT_TERMS_VERSION);
    expect(data?.consented_at).toBeTruthy();
    expect(data?.consented_at).not.toBe(oldConsentedAt);
  } finally {
    await deleteStudent(student.id);
  }
});

test('用户菜单导出本人数据为可读 JSON', async ({ page }) => {
  const { createStudent, deleteStudent, login, adminClient } = await import('./helpers');
  const student = await createStudent();
  try {
    const admin = adminClient();
    const { data: essay, error: essayError } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '导出流程作文',
    }).select('id').single();
    expect(essayError).toBeNull();
    const { error: revisionError } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: student.id, revision_number: 1, input: { content: '导出正文'.repeat(30) }, origin: 'submitted',
    });
    expect(revisionError).toBeNull();

    await login(page, student.email, student.password);
    await page.getByRole('button', { name: '账户菜单' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出我的数据' }).click();
    const download = await downloadPromise;
    const path = await download.path();
    const { readFileSync } = await import('node:fs');
    const payload = JSON.parse(readFileSync(path, 'utf8'));
    expect(payload.account.email).toBe(student.email);
    expect(payload.essays.some((item: { title: string }) => item.title === '导出流程作文')).toBe(true);
    expect(payload.orders).toEqual([]);
  } finally {
    await deleteStudent(student.id);
  }
});

test('用户菜单二次确认注销账号并删除全部内容', async ({ page }) => {
  const { createStudent, deleteStudent, login, adminClient } = await import('./helpers');
  const student = await createStudent();
  const admin = adminClient();
  try {
    const { data: essay, error: essayError } = await admin.from('essays').insert({
      user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '注销流程作文',
    }).select('id').single();
    expect(essayError).toBeNull();
    const { error: revisionError } = await admin.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: student.id, revision_number: 1, input: { content: '注销正文'.repeat(30) }, origin: 'submitted',
    });
    expect(revisionError).toBeNull();

    await login(page, student.email, student.password);
    await page.getByRole('button', { name: '账户菜单' }).click();
    await page.getByRole('button', { name: '注销账号' }).click();
    const confirmButton = page.getByRole('button', { name: '确认永久注销' });
    await expect(confirmButton).toBeDisabled();
    await page.getByLabel('输入本人邮箱确认注销').fill(student.email);
    await expect(confirmButton).toBeEnabled();
    await confirmButton.click();

    await expect(page.getByRole('link', { name: '登录', exact: true })).toBeVisible();
    const { data: authUser, error: authError } = await admin.auth.admin.getUserById(student.id);
    expect(authError).toBeTruthy();
    expect(authUser.user).toBeNull();
    const { data: essays } = await admin.from('essays').select('id').eq('user_id', student.id);
    expect(essays).toEqual([]);
  } finally {
    await deleteStudent(student.id);
  }
});

test('注册验证回调携带条款版本时自动记录同意且不再显示横幅', async ({ page }) => {
  const { deleteStudent, adminClient } = await import('./helpers');
  const { CURRENT_TERMS_VERSION } = await import('../../src/lib/account/terms');
  const admin = adminClient();
  const email = `e2e-signup-${crypto.randomUUID()}@example.test`;
  const password = `E2E!${crypto.randomUUID()}a9`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: false });
  expect(createError).toBeNull();
  const studentId = created.user!.id;
  try {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'signup', email, password });
    expect(error).toBeNull();
    await page.goto(`/auth/confirm?token_hash=${data.properties!.hashed_token}&type=signup&consent=${CURRENT_TERMS_VERSION}`);
    await expect(page).toHaveURL('http://127.0.0.1:3000/chat');
    await expect(page.locator('.consent-gate')).toBeHidden();

    const { data: consent } = await admin.from('consent_records')
      .select('terms_version, consented_at').eq('user_id', studentId).single();
    expect(consent?.terms_version).toBe(CURRENT_TERMS_VERSION);
    expect(consent?.consented_at).toBeTruthy();
  } finally {
    await deleteStudent(studentId);
  }
});

test('recovery 验证后可设置新密码并用新密码登录', async ({ page }) => {
  const { createStudent, deleteStudent, adminClient, login } = await import('./helpers');
  const student = await createStudent();
  const newPassword = `E2E!${crypto.randomUUID()}b8`;
  try {
    const { data, error } = await adminClient().auth.admin.generateLink({ type: 'recovery', email: student.email });
    expect(error).toBeNull();
    await page.goto(`/auth/confirm?token_hash=${data.properties!.hashed_token}&type=recovery&next=%2Fchat`);
    await expect(page).toHaveURL(/\/reset-password\?next=/);
    await page.getByLabel('新密码', { exact: true }).fill(newPassword);
    await page.getByLabel('确认新密码').fill(newPassword);
    await page.getByRole('button', { name: '保存新密码' }).click();
    await expect(page).toHaveURL('http://127.0.0.1:3000/chat');

    await page.getByRole('button', { name: '账户菜单' }).click();
    await page.getByRole('button', { name: '退出' }).click();
    await login(page, student.email, newPassword);
    await expect(page.getByLabel('输入消息')).toBeVisible();
  } finally {
    await deleteStudent(student.id);
  }
});
