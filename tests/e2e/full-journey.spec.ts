import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, grantPilotAccess, login, seedReport } from './helpers';

// 完整旅程：报告页 → 修改稿表单 → 打印 → 携带报告上下文的对话答疑。

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

test('登录到报告、修改稿、打印与带出处答疑的完整旅程', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const fixture = await seedReport(student.id);

    // 历史报告入口：从报告页进入，完整上下文（分数、轨迹、出处）可用。
    await page.goto(`/reports/${fixture.reportId}`);
    await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    await expect(page.getByText('第 1 稿', { exact: true })).toBeVisible();
    await expect(page.getByText('+3')).toBeVisible();

    // 修改稿入口回到独立报告表单并预填正文，不再展示个人扣次。
    await page.getByRole('link', { name: '按建议修改' }).click();
    await expect(page).toHaveURL(new RegExp(`/reports/new\\?revise=${fixture.revisionId}`));
    await expect(page.getByLabel('作文正文 *')).not.toHaveValue('');
    await expect(page.getByRole('button', { name: '重新批改', exact: true })).toBeVisible();

    // 移动端保留下一行动 sticky；打印时导航与操作隐藏，版心不溢出。
    await page.goto(`/reports/${fixture.reportId}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.report-workspace__next')).toHaveCSS('position', 'sticky');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('navigation', { name: '产品导航' })).toBeHidden();
    await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
    await page.emulateMedia({ media: 'screen' });

    // 旧报告进入对话继续讨论，上下文标识准确。
    await page.getByRole('link', { name: '针对此报告提问' }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?report=${fixture.reportId}`));
    await expect(page.locator('.context-badge')).toContainText('《作品甲》与《作品乙》：孤独的呈现');
    await expect(page.locator('.context-badge')).toContainText('报告');

    // 带出处答疑：同一输入框提问，出处从阅读层打开。
    const answer = '用作者选择如何建构意义来组织分析。';
    await page.route('**/api/chat', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        conversationId: '11111111-2222-3333-4444-555555555555',
        userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001', assistantMessageId: crypto.randomUUID(),
        replayed: false, warning: null, message: answer,
        decision: {
          kind: 'reply', message: answer, context: EMPTY_CONTEXT,
          structured: {
            qa: {
              kind: 'answer',
              claims: [{ text: answer, citations: [{ chunkId: 'knowledge-1', sourceId: 'paper1-guide-2025', title: '非文学文本的分析技巧', pageStart: 26, pageEnd: 26, excerpt: '分析作者选择时，要联系形式特征与意义建构。', kind: 'textbook' }] }],
              paragraphFeedback: null,
            },
          },
        },
      }),
    }));
    await page.getByLabel('输入消息').fill('怎样组织分析段落？');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.getByText(answer)).toBeVisible();
    await page.getByRole('button', { name: '出处 1：《非文学文本的分析技巧》第 26 页' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('分析作者选择时，要联系形式特征与意义建构。')).toBeVisible();
    await page.getByRole('button', { name: '关闭出处' }).click();
  } finally {
    await deleteStudent(student.id);
  }
});

test('上传控件坐在正文输入框内，覆盖非空正文前可取消或确认', async ({ page }) => {
  const student = await createStudent();
  const original = '这是已经粘贴的作文正文，不能在未确认时被上传结果覆盖。';
  const replacement = '这是上传文件解析出的新正文，只有确认后才应该填入。';
  try {
    await login(page, student.email, student.password);
    await page.route('**/api/uploads', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ text: replacement }),
    }));
    await page.goto('/reports/new');
    const upload = page.locator('#upload-0');
    const content = page.locator('#content-0');
    await expect(content.locator('..').getByRole('button', { name: '上传作文', exact: true })).toBeVisible();
    expect(await upload.evaluate((element) => {
      const textarea = document.querySelector('#content-0');
      return textarea !== null
        && element.closest('.essay-input') === textarea.closest('.essay-input')
        && (element.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
    })).toBe(true);

    await content.fill(original);
    page.once('dialog', (dialog) => void dialog.dismiss());
    await upload.setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('新正文') });
    await expect(page.getByText('已取消替换，原正文保持不变。')).toBeVisible();
    await expect(content).toHaveValue(original);

    page.once('dialog', (dialog) => void dialog.accept());
    await upload.setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('新正文') });
    await expect(content).toHaveValue(replacement);
  } finally {
    await deleteStudent(student.id);
  }
});

test('上传中新增正文时，完成回调重新确认且取消后不显示已填入', async ({ page }) => {
  const student = await createStudent();
  const uploaded = '这是上传文件解析出的正文，不应覆盖上传期间新增的内容。';
  const duringUpload = '这是上传等待期间新增的正文，完成时必须重新询问是否替换。';
  let releaseUpload!: () => void;
  let markUploadStarted!: () => void;
  const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
  const uploadStarted = new Promise<void>((resolve) => { markUploadStarted = resolve; });
  let confirmations = 0;
  try {
    await login(page, student.email, student.password);
    await page.route('**/api/uploads', async (route) => {
      markUploadStarted();
      await uploadGate;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: uploaded }) });
    });
    await page.goto('/reports/new');
    await page.locator('#upload-0').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from(uploaded) });
    await uploadStarted;
    await page.locator('#content-0').fill(duringUpload);
    page.once('dialog', (dialog) => {
      confirmations += 1;
      void dialog.dismiss();
    });

    releaseUpload();
    await expect(page.locator('.upload-field progress')).toHaveCount(0);
    expect(confirmations).toBe(1);
    await expect(page.locator('#content-0')).toHaveValue(duringUpload);
    await expect(page.getByText('已取消替换，原正文保持不变。')).toBeVisible();
    await expect(page.locator('.upload-field .form-success')).toHaveCount(0);
  } finally {
    releaseUpload();
    await deleteStudent(student.id);
  }
});

test('上传中提交后，完成回调不得穿透锁定或显示已填入', async ({ page }) => {
  const student = await createStudent();
  await grantPilotAccess(student.id);
  const original = '作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。';
  const uploaded = '上传完成后试图写入的另一份正文，不能在提交锁定期间覆盖原稿。';
  let releaseUpload!: () => void;
  let releaseReport!: () => void;
  let markUploadStarted!: () => void;
  const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
  const reportGate = new Promise<void>((resolve) => { releaseReport = resolve; });
  const uploadStarted = new Promise<void>((resolve) => { markUploadStarted = resolve; });
  let confirmations = 0;
  try {
    await login(page, student.email, student.password);
    await page.route('**/api/uploads', async (route) => {
      markUploadStarted();
      await uploadGate;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: uploaded }) });
    });
    await page.route('**/api/reports', async (route) => {
      await reportGate;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: '结束本次提交' }) });
    });
    await page.goto('/reports/new');
    await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
    await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
    await page.locator('#content-0').fill(original);
    await page.locator('#upload-0').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from(uploaded) });
    await uploadStarted;
    await page.getByRole('button', { name: '生成详细报告', exact: true }).click();
    await expect(page.getByText('正在生成详细报告', { exact: true })).toBeVisible();
    page.on('dialog', (dialog) => {
      confirmations += 1;
      void dialog.accept();
    });

    releaseUpload();
    await expect(page.locator('.upload-field progress')).toHaveCount(0);
    expect(confirmations).toBe(0);
    await expect(page.locator('#content-0')).toHaveValue(original);
    await expect(page.locator('.upload-field .form-success')).toHaveCount(0);
    releaseReport();
    await expect(page.locator('.composer .status-error')).toContainText('评分服务暂时不可用');
  } finally {
    releaseUpload();
    releaseReport();
    await deleteStudent(student.id);
  }
});

test('提交期间锁定正文、考核选项、上传和草稿保存，失败后恢复编辑', async ({ page }) => {
  const student = await createStudent();
  await grantPilotAccess(student.id);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    await login(page, student.email, student.password);
    await page.route('**/api/reports', async (route) => {
      await gate;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: '测试结束后恢复编辑' }) });
    });
    await page.goto('/reports/new');
    await page.locator('#source-0').fill('多年后，叙述者重返江边旧居，改道的河流与记忆彼此错位。');
    await page.locator('#question-0').fill('作者如何通过意象表现归乡经验？');
    await page.locator('#content-0').fill('作者借改道的河流表现归乡者的陌生感，并以旧居与现实的对比组织全文。');
    await page.getByRole('button', { name: '生成详细报告', exact: true }).click();

    await expect(page.getByText('正在生成详细报告', { exact: true })).toBeVisible();
    await expect(page.locator('#source-0')).toHaveAttribute('readonly', '');
    await expect(page.locator('#question-0')).toHaveAttribute('readonly', '');
    await expect(page.locator('#content-0')).toHaveAttribute('readonly', '');
    await expect(page.getByRole('radio', { name: 'Paper 1 文本分析' })).toBeDisabled();
    await expect(page.locator('.upload-field__button')).toBeDisabled();
    await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '生成详细报告', exact: true })).toBeDisabled();
    await expect(page.getByText(/本次消耗|剩余 \d+ 次/)).toHaveCount(0);

    release();
    await expect(page.locator('.composer .status-error')).toContainText('评分服务暂时不可用');
    await expect(page.locator('#content-0')).not.toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeEnabled();
  } finally {
    release();
    await deleteStudent(student.id);
  }
});
