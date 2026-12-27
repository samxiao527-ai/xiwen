import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };
const PARAGRAPH_PROMPT = '请对照评分标准逐句分析我接下来粘贴的段落。';

function chatResponse(message: string, extra: Record<string, unknown> = {}) {
  return {
    conversationId: '11111111-2222-3333-4444-555555555555',
    userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
    assistantMessageId: crypto.randomUUID(),
    replayed: false,
    warning: null,
    message,
    decision: { kind: 'reply', message, context: EMPTY_CONTEXT, ...extra },
  };
}

test.describe('聊天输入区', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('首屏文案、真实示例与输入区操作', async ({ page }) => {
    await page.goto('/chat');

    await expect(page.getByRole('heading', { name: '今天想分析什么' })).toBeVisible();
    await expect(page.getByText('粘贴作文、上传文件，或直接提问。反馈会关联评分标准与原文证据。')).toHaveCount(0);
    await expect(page.getByText('你可以这样开始')).toBeVisible();
    for (const example of ['生成一份 Paper 1 详细报告', '对照标准分析这个段落', '比较多篇作文的共性问题', '结合作品证据回答一个问题']) {
      await expect(page.getByRole('button', { name: example })).toBeVisible();
    }
    await page.getByRole('button', { name: '对照标准分析这个段落' }).click();
    await expect(page.getByLabel('输入消息')).toHaveValue(PARAGRAPH_PROMPT);
    await expect(page.getByRole('button', { name: '发送' })).toBeEnabled();
    await expect(page.locator('.matrix-interactive')).toHaveCount(0);
    await expect(page.locator('.chat-empty__examples')).toBeVisible();
    await expect(page.getByText('展开全部能力')).toHaveCount(0);

    await expect(page.getByRole('button', { name: '附件' })).toBeVisible();
    await expect(page.getByLabel('输入消息')).toBeVisible();
    await expect(page.getByRole('button', { name: '发送' })).toBeVisible();
    const deepGrade = page.getByRole('button', { name: '深度批改', exact: true });
    const useEvidence = page.getByRole('button', { name: '作品证据', exact: true });
    await expect(deepGrade).toHaveAttribute('aria-pressed', 'true');
    await expect(useEvidence).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: '快捷键说明' })).toHaveCount(0);
    await expect(page.locator('#chat-input-hint')).toHaveText('Enter 发送，Shift + Enter 换行');
    // 两个模式开关 + 附件 + 发送，输入区不再有额外的快捷键按钮。
    expect(await page.locator('.chat-composer').getByRole('button').count()).toBe(4);

    // 点击示例只填入输入框，不直接发送。
    await page.getByRole('button', { name: '对照标准分析这个段落' }).click();
    await expect(page.getByLabel('输入消息')).toHaveValue(PARAGRAPH_PROMPT);
  });

  test('刷新后恢复草稿并可发送', async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem('xiwen:chat-draft:new', JSON.stringify({ text: '刷新后这条草稿必须可发送', attachments: [] }));
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await expect(input).toHaveValue('刷新后这条草稿必须可发送');
    await expect(page.getByRole('button', { name: '发送' })).toBeEnabled();
  });

  test('Enter 发送、Shift+Enter 换行，发送后清空输入', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('收到。')) });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('作者意图怎么写进段落？');
    await input.press('Enter');
    await expect(page.getByText('收到。')).toBeVisible();
    await expect(input).toHaveValue('');
    expect(requests).toBe(1);

    await input.fill('第一行');
    await input.press('Shift+Enter');
    await expect(input).toHaveValue('第一行\n');
    await input.fill('第一行\n第二行');
    expect(requests).toBe(1);
    await input.press('Enter');
    await expect(page.getByText('收到。')).toHaveCount(2);
    expect(requests).toBe(2);
  });

  test('中文输入法组合状态不会误发送', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('收到。')) });
    });
    await page.goto('/chat');
    const input = page.getByLabel('输入消息');
    await input.click();

    // A. 组合进行中按 Enter 属于选字确认（isComposing / keyCode 229），不发送也不插入换行。
    await page.evaluate(() => {
      const el = document.getElementById('chat-input');
      el?.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(el, 'zuowen');
      el?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.evaluate(() => {
      const el = document.getElementById('chat-input');
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(event, 'isComposing', { get: () => true });
      Object.defineProperty(event, 'keyCode', { get: () => 229 });
      el?.dispatchEvent(event);
    });
    expect(requests).toBe(0);
    await expect(input).toHaveValue('zuowen');

    // B. compositionend 时间窗内的确认 Enter（Safari 事件顺序问题）不发送。
    await page.evaluate(() => {
      const el = document.getElementById('chat-input');
      el?.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '作文' }));
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(el, '作文');
      el?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await input.press('Enter');
    expect(requests).toBe(0);
    await expect(input).toHaveValue('作文');

    // C. isComposing 的 keydown 直接被忽略。
    await page.evaluate(() => {
      const el = document.getElementById('chat-input');
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(event, 'isComposing', { get: () => true });
      el?.dispatchEvent(event);
    });
    expect(requests).toBe(0);

    // D. 组合彻底结束后 Enter 正常发送。
    await page.waitForTimeout(60);
    await input.press('Enter');
    await expect.poll(() => requests).toBe(1);
  });

  test('空内容不可发送', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('收到。')) });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('   ');
    await expect(page.getByRole('button', { name: '发送' })).toBeDisabled();
    await input.press('Enter');
    expect(requests).toBe(0);
    await expect(input).toHaveValue('   ');
  });

  test('处理期间防止同一任务重复提交', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      await new Promise((resolve) => setTimeout(resolve, 350));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('处理完成。')) });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('第一问');
    await input.press('Enter');
    await expect.poll(() => requests).toBe(1);

    await expect(page.getByRole('button', { name: '停止等待' })).toBeVisible();
    await expect(page.getByRole('button', { name: '发送' })).toHaveCount(0);
    await input.press('Enter');
    expect(requests).toBe(1);

    await expect(page.getByText('处理完成。')).toBeVisible();
    await expect(input).toHaveValue('');
    // 完成后发送恢复可用性规则：空输入禁用，输入内容后即可再次发送。
    await expect(page.getByRole('button', { name: '发送' })).toBeDisabled();
    await input.fill('第二问');
    await expect(page.getByRole('button', { name: '发送' })).toBeEnabled();
  });

  test('等待回复期间输入框立即清空，发送失败时恢复原文', async ({ page }) => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      if (requests === 1) {
        await firstGate;
        return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: '暂时无法回复，请稍后重试。你的输入已保留。' }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('收到。')) });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    const sent = 'paper1 应该用什么结构写';
    await input.fill(sent);
    await input.press('Enter');
    await expect.poll(() => requests).toBe(1);

    // 回复尚未返回：用户气泡与等待状态已出现，但输入框不得继续保留已发送原文。
    await expect(page.locator('.message-user')).toContainText(sent);
    await expect(page.getByText('正在等待回复')).toBeVisible();
    await expect(input).toHaveValue('');

    // 发送失败：撤回乐观消息，并把原文恢复到输入框，便于原样重发。
    releaseFirst();
    await expect(page.locator('.message-scroll').getByRole('alert')).toContainText('操作未能完成，请稍后重试；你的数据未受影响。');
    await expect(page.locator('.message-user')).toHaveCount(0);
    await expect(input).toHaveValue(sent);

    await input.press('Enter');
    await expect(page.getByText('收到。')).toBeVisible();
    await expect(input).toHaveValue('');
    expect(requests).toBe(2);
  });

  test('网络失败保留输入，恢复后可原样重发', async ({ page }) => {
    let fail = true;
    let requests = 0;
    await page.route('**/api/chat', async (route) => {
      requests += 1;
      if (fail) {
        return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: '暂时无法回复，请稍后重试。你的输入已保留。' }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('这次成功了。')) });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('这段内容必须保留');
    await input.press('Enter');

    await expect(page.locator('.message-scroll').getByRole('alert')).toContainText('操作未能完成，请稍后重试；你的数据未受影响。');
    await expect(input).toHaveValue('这段内容必须保留');
    // 失败的乐观消息已撤回，用户气泡不存在。
    await expect(page.locator('.message-user')).toHaveCount(0);

    fail = false;
    await page.getByRole('button', { name: '重新生成' }).click();
    await expect(page.getByText('这次成功了。')).toBeVisible();
    await expect(input).toHaveValue('');
    expect(requests).toBe(2);
  });

  test('登录过期保留输入并提供重新登录入口', async ({ page }) => {
    await page.route('**/api/chat', async (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: '请先登录' }) }));
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('登录前的草稿');
    await input.press('Enter');

    await expect(page.locator('.message-scroll').getByRole('alert')).toContainText('操作未能完成，请稍后重试；你的数据未受影响。');
    await expect(input).toHaveValue('登录前的草稿');
    const relogin = page.getByRole('link', { name: '重新登录' });
    await expect(relogin).toBeVisible();
    expect(await relogin.getAttribute('href')).toContain('/login?auth=required');
  });

  test('附件标签展示读取状态，可移除与失败重试', async ({ page }) => {
    let uploadCalls = 0;
    let failUpload = true;
    await page.route('**/api/uploads', async (route) => {
      uploadCalls += 1;
      if (failUpload) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: '读取文件失败，请重试或直接粘贴正文' }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '提取到的作文正文' }) });
    });
    await page.goto('/chat');

    const fileInput = page.locator('#chat-attachment');
    await fileInput.setInputFiles({ name: 'broken.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('x') });
    await expect(page.getByText('文件暂时无法读取，请重试或直接粘贴正文。')).toBeVisible();
    expect(uploadCalls).toBe(1);

    failUpload = false;
    await page.getByRole('button', { name: '重试上传 broken.docx' }).click();
    await expect(page.getByText('已读取')).toBeVisible();
    expect(uploadCalls).toBe(2);

    await page.getByRole('button', { name: '移除附件 broken.docx' }).click();
    await expect(page.getByText('broken.docx')).toHaveCount(0);

    // 超过 5 MiB 的文件在本地直接拒绝，不走上传。
    await fileInput.setInputFiles({ name: 'huge.txt', mimeType: 'text/plain', buffer: Buffer.alloc(6 * 1024 * 1024, 97) });
    await expect(page.getByText('文件过大，不能超过 5 MiB')).toBeVisible();
    expect(uploadCalls).toBe(2);
  });

  test('发送时随消息提交已读取的附件', async ({ page }) => {
    await page.route('**/api/uploads', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '提取到的作文正文' }) }));
    let chatBody: { content?: string; attachments?: Array<Record<string, unknown>> } = {};
    await page.route('**/api/chat', async (route) => {
      chatBody = route.request().postDataJSON() as typeof chatBody;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('收到作文，我来处理。')) });
    });
    await page.goto('/chat');

    await page.locator('#chat-attachment').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('作文正文') });
    await expect(page.getByText('已读取')).toBeVisible();

    const input = page.getByLabel('输入消息');
    await input.fill('帮我批改这篇');
    await input.press('Enter');

    expect(chatBody.attachments?.[0]).toMatchObject({ filename: 'essay.txt', mimeType: 'text/plain', text: '提取到的作文正文' });
    await expect(page.getByText('收到作文，我来处理。')).toBeVisible();
    await expect(input).toHaveValue('');
    await expect(page.getByText('已读取')).toHaveCount(0);
  });

  test('不支持的格式和空文件在本地给出错误，不发起上传', async ({ page }) => {
    let uploadCalls = 0;
    await page.route('**/api/uploads', async (route) => {
      uploadCalls += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '不应读取' }) });
    });
    await page.goto('/chat');
    await page.getByRole('button', { name: '对照标准分析这个段落' }).click();
    await expect(page.getByLabel('输入消息')).toHaveValue(PARAGRAPH_PROMPT);

    const fileInput = page.locator('#chat-attachment');
    await fileInput.setInputFiles({ name: 'essay.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
    await expect(page.getByText(/文件格式不支持/)).toBeVisible();
    expect(uploadCalls).toBe(0);

    await page.getByRole('button', { name: '移除附件 essay.exe' }).click();
    await fileInput.setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
    await expect(page.getByText(/文件为空/)).toBeVisible();
    expect(uploadCalls).toBe(0);
  });

  test('上传中显示可访问的进度并允许取消', async ({ page }) => {
    await page.route('**/api/uploads', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '取消后不应填入' }) });
    });
    await page.goto('/chat');
    await page.getByRole('button', { name: '对照标准分析这个段落' }).click();
    await expect(page.getByLabel('输入消息')).toHaveValue(PARAGRAPH_PROMPT);
    await page.getByLabel('输入消息').fill('');

    await page.locator('#chat-attachment').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('作文正文') });
    await expect(page.getByRole('progressbar', { name: '上传 essay.txt' })).toBeVisible();
    await page.getByRole('button', { name: '取消上传 essay.txt' }).click();

    await expect(page.getByText('essay.txt')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '发送' })).toBeDisabled();
  });

  test('超过四个附件时保留前四个并明确提示', async ({ page }) => {
    await page.route('**/api/uploads', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '作文正文' }) });
    });
    await page.goto('/chat');
    await page.getByRole('button', { name: '对照标准分析这个段落' }).click();
    await expect(page.getByLabel('输入消息')).toHaveValue(PARAGRAPH_PROMPT);

    await page.locator('#chat-attachment').setInputFiles(Array.from({ length: 5 }, (_, index) => ({
      name: `essay-${index + 1}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(`作文 ${index + 1}`),
    })));

    await expect(page.locator('.attachment-chip')).toHaveCount(4);
    await expect(page.getByText('最多添加 4 个附件，请先移除已有附件')).toBeVisible();
    await expect(page.getByText('essay-5.txt')).toHaveCount(0);
  });

  test('多行输入自动增高并有上限', async ({ page }) => {
    await page.goto('/chat');
    const input = page.getByLabel('输入消息');
    const heightOf = () => input.evaluate((el) => (el as HTMLTextAreaElement).offsetHeight);

    const single = await heightOf();
    await input.fill(Array.from({ length: 6 }, (_, index) => `第${index + 1}行内容`).join('\n'));
    await page.waitForTimeout(50);
    const grown = await heightOf();
    expect(grown).toBeGreaterThan(single);

    await input.fill(Array.from({ length: 40 }, (_, index) => `很长的一行内容第${index + 1}行`).join('\n'));
    await page.waitForTimeout(50);
    const capped = await heightOf();
    expect(capped).toBeLessThanOrEqual(200);
    expect(capped).toBeGreaterThanOrEqual(grown);
  });
});
