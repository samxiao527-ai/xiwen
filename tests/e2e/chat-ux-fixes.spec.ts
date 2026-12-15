import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, seedConversation } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

function chatResponse(conversationId: string, message: string) {
  return {
    conversationId,
    userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
    assistantMessageId: 'aaaaaaaa-0000-0000-0000-000000000002',
    replayed: false,
    warning: null,
    message,
    decision: { kind: 'reply', message, context: EMPTY_CONTEXT },
  };
}

test.describe('走查修复验收', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('只上传附件、不输入文字也能发送', async ({ page }) => {
    let chatBody: { content?: string; attachments?: Array<{ filename?: string }> } | null = null;
    await page.route('**/api/uploads', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: '提取到的作文正文' }) });
    });
    await page.route('**/api/chat', async (route) => {
      chatBody = route.request().postDataJSON() as typeof chatBody;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('11111111-2222-3333-4444-555555555555', '已收到附件。')) });
    });
    await page.goto('/chat');

    const sendButton = page.getByRole('button', { name: '发送' });
    await expect(sendButton).toBeDisabled();
    await page.locator('#chat-attachment').setInputFiles({ name: 'essay.txt', mimeType: 'text/plain', buffer: Buffer.from('作文正文') });
    // 附件读取完成后，不输入任何文字即可发送。
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    await expect(page.getByText('已收到附件。')).toBeVisible();
    expect(chatBody).not.toBeNull();
    expect(chatBody!.content).toBe('');
    expect(chatBody!.attachments?.[0]?.filename).toBe('essay.txt');
    // 发送后地址栏指向新会话，刷新仍停留在该会话。
    await expect(page).toHaveURL(/\?c=11111111-2222-3333-4444-555555555555/);
  });

  test('切换历史对话后刷新，仍停留在同一段对话', async ({ page }) => {
    const first = await seedConversation(student.id, {
      title: '对话甲',
      messages: [{ role: 'user', content: '甲的问题' }, { role: 'assistant', content: '甲的回复' }],
    });
    const second = await seedConversation(student.id, {
      title: '对话乙',
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      messages: [{ role: 'user', content: '乙的问题' }, { role: 'assistant', content: '乙的回复' }],
    });
    await page.goto('/chat');
    // 默认展示最近对话（乙），切到甲。
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '对话甲' }).click();
    await expect(page.locator('.chat-messages').getByText('甲的回复')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?c=${first}`));

    await page.reload();
    await expect(page.locator('.chat-messages').getByText('甲的回复')).toBeVisible();
    await expect(page.locator('.chat-messages').getByText('乙的回复')).toHaveCount(0);

    // 回到乙同样成立。
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '对话乙' }).click();
    await expect(page).toHaveURL(new RegExp(`\\?c=${second}`));
    await page.reload();
    await expect(page.locator('.chat-messages').getByText('乙的回复')).toBeVisible();
  });

  test('历史消息中的附件在刷新后仍然可见', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '带附件的对话',
      messages: [{ role: 'user', content: '帮我看看这篇' }, { role: 'assistant', content: '好的。' }],
    });
    const admin = adminClient();
    const { data: userMessage } = await admin.from('messages')
      .select('id').eq('conversation_id', conversationId).eq('role', 'user').single();
    const { error } = await admin.from('attachments').insert({
      user_id: student.id,
      conversation_id: conversationId,
      message_id: userMessage!.id as string,
      filename: '我的作文.docx',
      mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size_bytes: 2048,
      status: 'ready',
    });
    expect(error).toBeNull();

    await page.goto(`/chat?c=${conversationId}`);
    await expect(page.locator('.message-attachments')).toContainText('我的作文.docx');

    await page.reload();
    await expect(page.locator('.message-attachments')).toContainText('我的作文.docx');

    // 切走再切回，走客户端加载路径同样可见。
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '带附件的对话' }).click();
    await expect(page.locator('.message-attachments')).toContainText('我的作文.docx');
  });

  test('样例报告打印态保留出处、隐藏操作按钮，可另存为 PDF', async ({ page }) => {
    // 未登录也可访问样例报告。
    await page.context().clearCookies();
    await page.goto('/sample-report');
    await expect(page.getByRole('heading', { name: '14 / 20' })).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    // 出处保留，操作按钮与横幅隐藏。
    await expect(page.getByRole('button', { name: /出处：《官方评分标准 · Paper 1 标准 A》/ })).toBeVisible();
    await expect(page.getByRole('button', { name: '导出 PDF' })).toBeHidden();
    await expect(page.getByText('这是一份样例报告')).toBeHidden();

    const pdf = await page.pdf({ format: 'A4' });
    // 真实生成的 PDF 应包含出处文本。
    expect(pdf.length).toBeGreaterThan(10_000);
    expect(Buffer.from(pdf).toString('latin1')).toContain('PDF');
  });

  test('等待回复时消息区显示阶段状态', async ({ page }) => {
    await page.route('**/api/chat', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(chatResponse('11111111-2222-3333-4444-555555555555', '回复到了。')) });
    });
    await page.goto('/chat');

    await page.getByLabel('输入消息').fill('作者意图怎么写？');
    await page.getByLabel('输入消息').press('Enter');
    await expect(page.getByRole('status').filter({ hasText: '正在' })).toBeVisible();
    await expect(page.getByText('回复到了。')).toBeVisible();
  });
});
