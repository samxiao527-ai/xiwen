import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, seedConversation } from './helpers';

test.describe('对话历史与工作区布局', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('显式对话深链直接展示旧消息', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '旧答疑',
      messages: [
        { role: 'user', content: '旧的问题' },
        { role: 'assistant', content: '旧的回答' },
      ],
    });
    await page.goto(`/chat?c=${conversationId}`);

    await expect(page.getByText('旧的问题')).toBeVisible();
    await expect(page.locator('.chat-messages').getByText('旧的回答')).toBeVisible();
    // 已有对话时不再显示首屏空态文案。
    await expect(page.getByRole('heading', { name: '今天想分析什么' })).toHaveCount(0);
  });

  test('/ask 进入统一聊天并保留旧消息，新消息续写同一对话', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '带出处答疑',
      messages: [
        { role: 'user', content: '之前的答疑问题' },
        { role: 'assistant', content: '之前的答疑回答' },
      ],
    });
    let requestBody: { conversationId?: string } = {};
    await page.route('**/api/chat', async (route) => {
      requestBody = route.request().postDataJSON() as typeof requestBody;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId,
          userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000f1',
          assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000f2',
          replayed: false,
          warning: null,
          message: '新的回答',
          decision: { kind: 'reply', message: '新的回答', context: { currentObject: null, pendingConfirmation: null, pendingScope: null } },
        }),
      });
    });

    await page.goto('/ask');
    // /ask 并入统一聊天界面，旧消息仍在。
    await expect(page.getByText('之前的答疑问题')).toBeVisible();
    await expect(page.locator('.chat-messages').getByText('之前的答疑回答')).toBeVisible();
    await expect(page.getByLabel('输入消息')).toBeVisible();

    const input = page.getByLabel('输入消息');
    await input.fill('接着问一个问题');
    await page.getByRole('button', { name: '发送' }).click();

    await expect(page.locator('.chat-messages').getByText('新的回答')).toBeVisible();
    expect(requestBody.conversationId).toBe(conversationId);
  });

  test('桌面侧栏列出历史对话并可切换，可收起展开', async ({ page }) => {
    await seedConversation(student.id, {
      title: '第一次对话',
      messages: [
        { role: 'user', content: '甲问' },
        { role: 'assistant', content: '甲答' },
      ],
      updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    await seedConversation(student.id, {
      title: '第二次对话',
      messages: [
        { role: 'user', content: '乙问' },
        { role: 'assistant', content: '乙答' },
      ],
      updatedAt: new Date().toISOString(),
    });

    await page.goto('/chat');
    const sidebar = page.locator('#conversation-sidebar');
    await expect(sidebar).toBeVisible();
    await expect(sidebar.locator('.conversation-item', { hasText: '第一次对话' })).toBeVisible();
    await expect(sidebar.locator('.conversation-item', { hasText: '第二次对话' })).toBeVisible();

    // 默认是新对话；点击历史项后加载对应消息。
    await expect(page.getByText('乙问')).toHaveCount(0);
    await sidebar.locator('.conversation-item', { hasText: '第二次对话' }).click();
    await expect(page.getByText('乙问')).toBeVisible();
    await sidebar.locator('.conversation-item', { hasText: '第一次对话' }).click();
    await expect(page.getByText('甲问')).toBeVisible();
    await expect(page.getByText('乙问')).toHaveCount(0);

    // 桌面可收起为 56px 图标栏并展开。
    const toggle = page.getByRole('button', { name: '收起历史' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(sidebar).toHaveCSS('width', '56px');
    await expect(page.getByRole('button', { name: '展开历史' })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: '展开历史' }).click();
    await expect(sidebar).toHaveCSS('width', '280px');
  });

  test('390px 移动端历史收进抽屉且无横向溢出', async ({ page }) => {
    await seedConversation(student.id, {
      title: '移动端对话',
      messages: [
        { role: 'user', content: '抽屉里的问题' },
        { role: 'assistant', content: '抽屉里的回答' },
      ],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/chat');

    await expect(page.locator('#conversation-sidebar')).toBeHidden();

    const drawerTrigger = page.getByRole('button', { name: '记录', exact: true });
    await expect(drawerTrigger).toHaveAttribute('aria-expanded', 'false');
    await drawerTrigger.click();
    const drawer = page.getByRole('dialog', { name: '历史对话' });
    await expect(drawer).toBeVisible();
    await expect(drawerTrigger).toHaveAttribute('aria-expanded', 'true');

    await drawer.locator('.conversation-item', { hasText: '移动端对话' }).click();
    await expect(drawer).toBeHidden();
    await expect(drawerTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.chat-messages').getByText('抽屉里的问题')).toBeVisible();

    // Escape 也可以关闭抽屉。
    await drawerTrigger.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(hasOverflow).toBe(false);
  });

  test('输入框上方轻量标识当前讨论对象', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '对象对话',
      context: { currentObject: { type: 'essay', id: crypto.randomUUID(), title: '作品甲', at: new Date().toISOString() } },
      messages: [{ role: 'user', content: '这篇怎么样' }],
    });
    await page.goto(`/chat?c=${conversationId}`);

    await expect(page.getByText('当前讨论：《作品甲》')).toBeVisible();
  });

  test('出处桌面从右侧打开，关闭后保留消息滚动位置', async ({ page }) => {
    const citation = {
      chunkId: 'knowledge-1', sourceId: 'paper1-guide-2025', title: '非文学文本的分析技巧',
      pageStart: 26, pageEnd: 27, excerpt: '分析作者选择时，要联系形式特征与意义建构。', kind: 'textbook',
    };
    const messages: Array<{ role: 'user' | 'assistant'; content: string; citations?: unknown[] }> = Array.from({ length: 28 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      content: `第 ${index + 1} 条占位消息，内容要足够长才能撑起滚动区域。`,
    }));
    messages[4] = { role: 'assistant', content: '带出处的回答', citations: [citation] };
    const conversationId = await seedConversation(student.id, { title: '出处对话', messages });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/chat?c=${conversationId}`);

    const list = page.locator('.message-scroll');
    await list.evaluate((el) => { el.scrollTop = 150; });

    await page.getByRole('button', { name: '出处 1：《非文学文本的分析技巧》第 26–27 页' }).click();
    const dialog = page.getByRole('dialog', { name: '非文学文本的分析技巧' });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.x + box.width - 1280)).toBeLessThanOrEqual(2);
    const keptScroll = await list.evaluate((el) => el.scrollTop);

    await page.getByRole('button', { name: '关闭出处' }).click();
    await expect(dialog).toBeHidden();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(keptScroll);
  });

  test('390px 移动端出处以底部阅读层展示', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '移动出处',
      messages: [{
        role: 'assistant',
        content: '带出处的回答',
        citations: [{
          chunkId: 'knowledge-1', sourceId: 'paper1-guide-2025', title: '非文学文本的分析技巧',
          pageStart: 26, pageEnd: 26, excerpt: '分析作者选择时，要联系形式特征与意义建构。', kind: 'textbook',
        }],
      }],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/chat?c=${conversationId}`);

    await page.getByRole('button', { name: '出处 1：《非文学文本的分析技巧》第 26 页' }).click();
    const dialog = page.getByRole('dialog', { name: '非文学文本的分析技巧' });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.y + box.height - 844)).toBeLessThanOrEqual(2);
    await page.getByRole('button', { name: '关闭出处' }).click();
    await expect(dialog).toBeHidden();
  });

  test('新对话清空当前消息与对象', async ({ page }) => {
    await seedConversation(student.id, {
      title: '旧对话',
      messages: [{ role: 'user', content: '旧消息内容' }],
    });
    await page.goto('/chat');
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '旧对话' }).click();
    await expect(page.locator('.chat-messages').getByText('旧消息内容')).toBeVisible();

    await page.getByRole('button', { name: '开始新对话' }).click();
    await expect(page.locator('.chat-messages').getByText('旧消息内容')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '今天想分析什么' })).toBeVisible();
  });

  test('/chat?revise= 从旧报告入口带回修改稿：预填正文并轻量标识当前作文', async ({ page }) => {
    const admin = adminClient();
    const { data: essay, error: essayError } = await admin.from('essays')
      .insert({ user_id: student.id, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '深夜食堂' }).select().single();
    if (essayError) throw essayError;
    const content = '我的作文正文内容，需要继续修改。'.repeat(4);
    const { data: revision, error: revisionError } = await admin.from('essay_revisions')
      .insert({
        essay_id: essay!.id, user_id: student.id, revision_number: 1,
        input: {
          course: 'language_literature', level: 'SL', assessmentType: 'paper1',
          responses: [{ sourceText: '被分析原文内容，足够长的原文片段。'.repeat(3), guidingQuestion: '作者如何表现孤独？', content }],
        },
      }).select().single();
    if (revisionError) throw revisionError;

    await page.goto(`/chat?revise=${revision!.id}`);
    // 旧入口不破坏：报告页带回的修改稿直接进入聊天工作区。
    await expect(page.getByLabel('输入消息')).toHaveValue(content);
    await expect(page.getByText('当前讨论：《深夜食堂》')).toBeVisible();
    await expect(page.getByRole('button', { name: '发送' })).toBeVisible();
  });

  test('在途发送切换到其他对话：响应只落在原会话，不污染当前视图', async ({ page }) => {
    const aId = await seedConversation(student.id, {
      title: '会话甲',
      updatedAt: new Date().toISOString(),
      messages: [
        { role: 'user', content: '甲的旧问题' },
        { role: 'assistant', content: '甲的旧回答' },
      ],
    });
    const bId = await seedConversation(student.id, {
      title: '会话乙',
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
      messages: [
        { role: 'user', content: '乙的旧问题' },
        { role: 'assistant', content: '乙的旧回答' },
      ],
    });

    const bodies: Array<{ conversationId?: string }> = [];
    let releaseFirst: (() => void) | null = null;
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as { conversationId?: string };
      if (bodies.length === 0) {
        bodies.push(body);
        // 延迟甲的响应，直到测试切换到会话乙之后放行。
        await new Promise<void>((resolve) => { releaseFirst = resolve; });
        // 模拟服务端在响应前已持久化这一回合（与 /api/chat 的落库语义一致）。
        const admin = adminClient();
        await admin.from('messages').insert([
          { conversation_id: aId, user_id: student.id, role: 'user', content: '甲的新问题', kind: 'question', citations: [] },
          { conversation_id: aId, user_id: student.id, role: 'assistant', content: '甲的迟到回答', kind: 'answer', citations: [] },
        ]);
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: aId,
            userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c1',
            assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c2',
            replayed: false, warning: null, message: '甲的迟到回答',
            decision: {
              kind: 'reply', message: '甲的迟到回答',
              context: {
                currentObject: { type: 'essay', id: crypto.randomUUID(), title: '甲的作文', at: new Date().toISOString() },
                pendingConfirmation: null, pendingScope: null,
              },
            },
          }),
        });
        return;
      }
      bodies.push(body);
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          conversationId: bId,
          userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000d1',
          assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000d2',
          replayed: false, warning: null, message: '乙的新回答',
          decision: { kind: 'reply', message: '乙的新回答', context: { currentObject: null, pendingConfirmation: null, pendingScope: null } },
        }),
      });
    });

    await page.goto(`/chat?c=${aId}`);
    // 从会话甲的显式深链开始发送。
    await expect(page.getByText('甲的旧问题')).toBeVisible();

    const input = page.getByLabel('输入消息');
    await input.fill('甲的新问题');
    await input.press('Enter');
    await expect.poll(() => bodies.length).toBe(1);

    // 响应仍在途时切换到会话乙。
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '会话乙' }).click();
    await expect(page.locator('.chat-messages').getByText('乙的旧问题')).toBeVisible();
    await expect(page.locator('.chat-messages').getByText('甲的新问题')).toHaveCount(0);

    // 放行甲的迟到响应：不得追加到会话乙，也不得把上下文或会话标识拉回到甲。
    releaseFirst!();
    await expect(page.locator('.chat-messages').getByText('乙的旧回答')).toBeVisible();
    await expect(page.locator('.chat-messages').getByText('甲的迟到回答')).toHaveCount(0);
    await expect(page.getByText('当前讨论：《甲的作文》')).toHaveCount(0);

    // 当前仍是会话乙：在乙中发送，请求必须携带乙的 conversationId。
    await input.fill('乙的新问题');
    await input.press('Enter');
    await expect(page.locator('.chat-messages').getByText('乙的新回答')).toBeVisible();
    expect(bodies[1]?.conversationId).toBe(bId);

    // 历史可恢复：回到会话甲，服务端保存的完整回合仍在（草稿也按会话恢复，因此限定消息列表断言）。
    await page.locator('.conversation-sidebar .conversation-item', { hasText: '会话甲' }).click();
    const messageList = page.getByRole('list', { name: '对话消息' });
    await expect(messageList.getByText('甲的新问题')).toBeVisible();
    await expect(messageList.getByText('甲的迟到回答')).toBeVisible();
  });

  test('在途发送时开始新对话：迟到响应不落到新对话', async ({ page }) => {
    const aId = await seedConversation(student.id, {
      title: '唯一会话',
      messages: [
        { role: 'user', content: '旧问题' },
        { role: 'assistant', content: '旧回答' },
      ],
    });
    const bodies: Array<{ conversationId?: string }> = [];
    let releaseFirst: (() => void) | null = null;
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as { conversationId?: string };
      if (bodies.length === 0) {
        bodies.push(body);
        await new Promise<void>((resolve) => { releaseFirst = resolve; });
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: aId,
            userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000e1',
            assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000e2',
            replayed: false, warning: null, message: '甲的迟到回答二',
            decision: { kind: 'reply', message: '甲的迟到回答二', context: { currentObject: null, pendingConfirmation: null, pendingScope: null } },
          }),
        });
        return;
      }
      bodies.push(body);
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          conversationId: crypto.randomUUID(),
          userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000f1',
          assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000f2',
          replayed: false, warning: null, message: '新回答',
          decision: { kind: 'reply', message: '新回答', context: { currentObject: null, pendingConfirmation: null, pendingScope: null } },
        }),
      });
    });

    await page.goto(`/chat?c=${aId}`);
    await expect(page.getByText('旧问题')).toBeVisible();
    const input = page.getByLabel('输入消息');
    await input.fill('甲的问题二');
    await input.press('Enter');
    await expect.poll(() => bodies.length).toBe(1);

    // 响应在途时开始新对话。
    await page.getByRole('button', { name: '开始新对话' }).click();
    await expect(page.getByRole('heading', { name: '今天想分析什么' })).toBeVisible();

    releaseFirst!();
    await page.waitForTimeout(200);
    // 甲的迟到响应不得落到新对话。
    await expect(page.getByText('甲的迟到回答二')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '今天想分析什么' })).toBeVisible();

    // 新对话的提交不应被拉回原会话（不带 conversationId）。
    await input.fill('全新的问题');
    await input.press('Enter');
    await expect(page.getByText('新回答')).toBeVisible();
    expect(bodies[1]?.conversationId).toBeUndefined();
  });
});

test('未登录访问 /ask 回独立登录页，密码登录经 next 恢复到统一聊天', async ({ page }) => {
  await page.goto('/ask');
  await expect(page).toHaveURL(/\/login\?auth=required/);
  await expect(page).toHaveURL(/next=%2Fask/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.getByRole('tab', { name: '登录' })).toHaveAttribute('aria-selected', 'true');

  const student = await createStudent();
  try {
    await login(page, student.email, student.password, '/ask');
    // 登录后恢复进统一聊天（/ask 并入首页聊天工作区）。
    await expect(page.getByLabel('输入消息')).toBeVisible({ timeout: 10_000 });
    expect(page.url()).not.toContain('auth=required');
  } finally {
    await deleteStudent(student.id);
  }
});
