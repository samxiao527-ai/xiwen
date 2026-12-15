import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedConversation } from './helpers';

test.describe('聊天界面像素级走查', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    if (student) await deleteStudent(student.id);
  });

  test('欢迎区使用 Matrix 视觉锚点、左对齐标题与双列示例', async ({ page }) => {
    await page.goto('/chat?new=1');

    await expect(page.locator('.chat-greeting')).toHaveCSS('font-size', '28px');
    await expect(page.locator('.chat-greeting')).toHaveCSS('font-weight', '600');
    await expect(page.locator('.chat-empty')).toHaveCSS('text-align', 'start');
    await expect(page.locator('.matrix-interactive')).toBeVisible();
    await expect(page.locator('.matrix-tile')).toHaveCount(6);
    await expect(page.locator('.chat-examples button')).toHaveCount(4);
    for (const label of ['批改我的 Paper 1', '分析这个段落', '我最近作文的共性问题', '作者意图怎么写进分析']) {
      await expect(page.getByRole('button', { name: label })).toBeVisible();
    }
    await expect(page.locator('.chat-examples')).toHaveCSS('display', 'grid');
    await expect(page.locator('.chat-examples button').first()).toHaveCSS('block-size', '52px');
    await expect(page.locator('.chat-examples button').first()).toHaveCSS('border-radius', '10px');
    await expect(page.getByText('展开全部能力')).toHaveCount(0);
    await expect(page.locator('.chat-capability-details')).toHaveCount(0);
  });

  test('Matrix 支持连续点击与键盘触发，减少动态效果偏好下保持静态', async ({ page }) => {
    await page.goto('/chat?new=1');
    const matrix = page.getByRole('button', { name: '播放 Matrix 动效' });
    const firstTile = page.locator('.matrix-tile').first();

    await expect(matrix).toHaveAttribute('data-pulse', '0');
    await matrix.click();
    await expect(matrix).toHaveAttribute('data-pulse', '1');
    await expect.poll(() => firstTile.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
    await matrix.click();
    await expect(matrix).toHaveAttribute('data-pulse', '2');
    await matrix.focus();
    await matrix.press('Enter');
    await expect(matrix).toHaveAttribute('data-pulse', '3');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await matrix.press('Space');
    await expect(matrix).toHaveAttribute('data-pulse', '4');
    await expect.poll(() => firstTile.evaluate((element) => element.getAnimations().length)).toBe(0);
  });

  test('回复列与输入列相对工作区居中，AI 消息具有 32px 头像和清晰轮次间距', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '视觉走查',
      messages: [
        { role: 'user', content: '第一问' },
        { role: 'assistant', content: '第一段回复。\n\n证据分析：这一句需要回扣作者意图。' },
        { role: 'user', content: '第二问' },
        { role: 'assistant', content: '第二段回复。' },
      ],
    });
    await page.goto(`/chat?c=${conversationId}`);

    const geometry = await page.evaluate(() => {
      const main = document.querySelector('.chat-main')!.getBoundingClientRect();
      const list = document.querySelector('.chat-messages')!.getBoundingClientRect();
      const composer = document.querySelector('.chat-composer')!.getBoundingClientRect();
      return {
        listWidth: list.width,
        listCenterDelta: Math.abs((list.left + list.width / 2) - (main.left + main.width / 2)),
        composerCenterDelta: Math.abs((composer.left + composer.width / 2) - (main.left + main.width / 2)),
      };
    });
    expect(geometry.listWidth).toBe(768);
    expect(geometry.listCenterDelta).toBeLessThanOrEqual(1);
    expect(geometry.composerCenterDelta).toBeLessThanOrEqual(1);

    await expect(page.locator('.message-assistant .ai-avatar')).toHaveCount(2);
    await expect(page.locator('.message-assistant .ai-avatar').first()).toHaveCSS('inline-size', '32px');
    await expect(page.locator('.message-assistant .ai-avatar').first()).toHaveCSS('block-size', '32px');
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('font-size', '15px');
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('line-height', '26.25px');
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('color', 'rgb(51, 51, 51)');
    await expect(page.locator('.message-assistant').first()).toHaveCSS('margin-block-start', '12px');
    await expect(page.locator('.message-user').nth(1)).toHaveCSS('margin-block-start', '32px');
    await expect(page.locator('.message-assistant .assistant-meta').first()).toContainText('IB 中文 A');
    await expect(page.locator('.assistant-meta').first()).not.toContainText('学习助手');
  });

  test('输入区采用 200px 高度上限和圆形高对比发送按钮', async ({ page }) => {
    await page.goto('/chat?new=1');
    const input = page.getByLabel('输入消息');
    const send = page.getByRole('button', { name: '发送' });

    await expect(page.locator('.chat-composer')).toHaveCSS('border-radius', '16px');
    await expect(send).toHaveCSS('border-radius', '50%');
    await expect(send).toBeDisabled();
    await input.fill('作者意图怎么写？');
    await expect(send).toBeEnabled();
    await expect(send).toHaveCSS('background-color', 'rgb(79, 70, 229)');
    await expect(send).toHaveCSS('color', 'rgb(255, 255, 255)');

    await input.fill(Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 行`).join('\n'));
    await expect.poll(() => input.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(200);
  });

  test('历史回答保留引用数据并展示摘要，但不渲染资料界面', async ({ page }) => {
    const citations = Array.from({ length: 6 }, (_, index) => ({
      chunkId: `chunk-${index + 1}`,
      sourceId: 'official-langlit-2021',
      title: '官方评分标准',
      pageStart: index + 1,
      pageEnd: index + 1,
      excerpt: '评分标准原文',
      kind: 'official_rubric',
    }));
    const conversationId = await seedConversation(student.id, {
      messages: [{
        role: 'assistant', content: '这是已经保存的历史回答。', citations,
        structuredContent: { qa: { thinking: ['先核对历史问题，再保留本次判断重点。'] } },
      }],
    });
    await page.goto(`/chat?c=${conversationId}`);

    await expect(page.locator('.assistant-content')).toContainText('这是已经保存的历史回答。');
    await expect(page.locator('.assistant-thinking-summary')).toContainText('先核对历史问题');
    await expect(page.locator('.reference-list')).toHaveCount(0);
    await expect(page.locator('.reference-chip')).toHaveCount(0);
    await expect(page.getByText('官方评分标准')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('长对话向上滚动后出现回到底部，点击恢复最新回复', async ({ page }) => {
    const messages = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      content: `第 ${index + 1} 条消息。${'包含足够内容形成长对话，需要向上滚动才能回看。'.repeat(4)}`,
    }));
    const conversationId = await seedConversation(student.id, { messages });
    await page.goto(`/chat?c=${conversationId}`);
    const scroller = page.locator('.message-scroll');
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    await scroller.evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
    const button = page.getByRole('button', { name: '回到底部' });
    await expect(button).toBeVisible();
    await button.click();
    await expect.poll(() => scroller.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
    await expect(button).toBeHidden();
  });

  test('侧栏会话可重命名并在确认后删除', async ({ page }) => {
    const first = await seedConversation(student.id, { title: '原始标题', messages: [] });
    await seedConversation(student.id, {
      title: '待删除会话',
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      messages: [],
    });
    await page.goto(`/chat?c=${first}`);

    const renameItem = page.locator('.conversation-sidebar .conversation-item', { hasText: '原始标题' });
    await renameItem.hover();
    await page.getByRole('button', { name: '重命名 原始标题' }).click();
    await page.getByLabel('会话标题').fill('新的学习记录');
    await page.getByRole('button', { name: '保存标题' }).click();
    await expect(page.locator('.conversation-sidebar .conversation-title', { hasText: '新的学习记录' })).toBeVisible();

    const deleteItem = page.locator('.conversation-sidebar .conversation-item', { hasText: '待删除会话' });
    await deleteItem.hover();
    await page.getByRole('button', { name: '删除 待删除会话' }).click();
    await page.getByRole('button', { name: '确认删除会话' }).click();
    await expect(page.locator('.conversation-sidebar .conversation-item', { hasText: '待删除会话' })).toHaveCount(0);
  });

  test('课程菜单有真实入口，账户菜单首项可确认清除课程学习记忆', async ({ page }) => {
    let clearBody: { scope?: string; confirm?: boolean } | null = null;
    await page.route('**/api/memories/clear', async (route) => {
      clearBody = route.request().postDataJSON() as typeof clearBody;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cleared: 3, scope: 'all' }) });
    });
    await page.goto('/chat?new=1');

    await page.getByRole('button', { name: '课程菜单：析文 · IB 中文 A' }).click();
    await expect(page.getByText('当前课程')).toBeVisible();
    await expect(page.getByRole('link', { name: '新建会话' })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: '账户菜单' }).click();
    await page.getByRole('button', { name: '清除此课程学习记忆' }).click();
    await page.getByRole('button', { name: '确认清除学习记忆' }).click();
    await expect(page.getByRole('status')).toContainText('已清除 3 条学习记忆');
    expect(clearBody).toEqual({ scope: 'all', confirm: true });
  });
});
