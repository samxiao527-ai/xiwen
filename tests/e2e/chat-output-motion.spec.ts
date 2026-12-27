import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedConversation } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

test.describe('聊天输出动效', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('历史回复直接完整呈现，不重放打字动画', async ({ page }) => {
    const content = '这是已经保存在历史对话中的完整回复。\n\n打开会话时不应该再经历一次输出动画。';
    const conversationId = await seedConversation(student.id, {
      messages: [{ role: 'assistant', content }],
    });

    await page.goto(`/chat?c=${conversationId}`);

    const assistant = page.locator('.assistant-content').last();
    await assistant.waitFor();
    expect(await assistant.textContent()).toBe(content.replace(/\n{2,}/g, ''));
    await expect(page.locator('.stream-cursor')).toHaveCount(0);
    await expect(page.locator('.assistant-streaming')).toHaveCount(0);
  });

  test('减少动态效果时，新回复直接显示完整内容', async ({ page }) => {
    const content = '减少动态效果时，这段回复应该立即完整出现，而不是继续逐字播放。';
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          assistantMessageId: crypto.randomUUID(),
          message: content,
          decision: { kind: 'reply', message: content, context: EMPTY_CONTEXT },
        }),
      });
    });

    await page.goto('/chat');
    await page.getByLabel('输入消息').fill('测试减少动态效果');
    await page.getByRole('button', { name: '发送' }).click();

    const assistant = page.locator('.assistant-content').last();
    await assistant.waitFor();
    expect(await assistant.textContent()).toBe(content);
    await expect(page.locator('.stream-cursor')).toHaveCount(0);
    await expect(page.locator('.message-assistant').last()).toHaveCSS('opacity', '1');
  });

  test('等待回复只显示真实事件前的中性状态，并可停止等待', async ({ page }) => {
    let abortRoute: (() => void) | undefined;
    await page.route('**/api/chat', async (route) => {
      await new Promise<void>((resolve) => {
        abortRoute = () => {
          void route.abort().catch(() => {});
          resolve();
        };
      });
    });
    await page.goto('/chat');

    const input = page.getByLabel('输入消息');
    await input.fill('请先分析再回答');
    await page.getByRole('button', { name: '发送' }).click();

    await expect(page.getByText('正在等待回复')).toBeVisible();
    await expect(page.locator('.thinking-toggle')).toHaveCount(0);
    await expect(page.getByText('查看分析过程')).toHaveCount(0);
    await expect(page.getByText('深读文本…')).toHaveCount(0);
    await expect(page.locator('.thinking-step')).toHaveCount(0);
    await expect(page.locator('.matrix-thinking')).toBeVisible();

    await page.getByRole('button', { name: '停止等待' }).click();
    abortRoute?.();
    await expect(page.getByText('已停止等待本次回复；后台任务可能仍会继续。')).toBeVisible();
    await expect(page.locator('.message-user')).toHaveCount(0);
    await expect(input).toHaveValue('请先分析再回答');
    await expect(page.getByRole('button', { name: '发送' })).toBeVisible();
  });

  test('减少动态效果时，等待状态的 Matrix 不播放动画', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/chat', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          assistantMessageId: crypto.randomUUID(),
          message: '回复完成。',
          decision: { kind: 'reply', message: '回复完成。', context: EMPTY_CONTEXT },
        }),
      });
    });
    await page.goto('/chat');

    await page.getByLabel('输入消息').fill('检查减少动态效果');
    await page.getByRole('button', { name: '发送' }).click();
    const matrix = page.locator('.matrix-thinking');
    await expect(matrix).toBeVisible();
    await expect.poll(() => matrix.evaluate((element) => element.getAnimations().length)).toBe(0);
    await expect(page.getByText('回复完成。')).toBeVisible();
    await expect(matrix).toHaveCount(0);
  });

  test('正常模式的新回复逐字渐显并带流式光标，输出结束后完整呈现', async ({ page }) => {
    const content = '这是一段用于检查输出节奏的长回复。'.repeat(12);
    await page.route('**/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          assistantMessageId: crypto.randomUUID(),
          message: content,
          decision: { kind: 'reply', message: content, context: EMPTY_CONTEXT },
        }),
      });
    });

    await page.goto('/chat');
    const input = page.getByLabel('输入消息');
    await input.focus();
    await expect(page.locator('.chat-composer')).toHaveCSS('box-shadow', 'rgba(99, 102, 241, 0.07) 0px 0px 0px 4px, rgba(15, 23, 42, 0.08) 0px 10px 30px 0px');
    await expect(page.locator('.chat-composer')).toHaveCSS('border-color', 'rgb(203, 213, 225)');
    await expect(input).toHaveCSS('outline-style', 'none');
    await input.fill('测试正常输出动效');
    await page.getByRole('button', { name: '发送' }).click();

    const assistant = page.locator('.message-animated .assistant-content');
    await assistant.waitFor();
    await expect(page.locator('.assistant-content.is-revealing .stream-cursor')).toBeVisible();
    await expect(assistant).toHaveText(content, { timeout: 15_000 });
    await expect(page.locator('.stream-cursor')).toHaveCount(0);
    await expect(page.locator('.assistant-content.is-revealing')).toHaveCount(0);
  });

  test('答疑回复展示真实思考过程：完成后收起为用时摘要，可展开回看阶段', async ({ page }) => {
    const content = '先明确中心论点，再回到文本证据。';
    await page.route('**/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          assistantMessageId: crypto.randomUUID(),
          message: content,
          decision: {
            kind: 'reply',
            message: content,
            context: EMPTY_CONTEXT,
            structured: {
              qa: {
                kind: 'answer',
                claims: [{ text: content, citations: [] }],
                trace: {
                  version: 1,
                  durationMs: 2100,
                  steps: [
                    { stage: 'understanding', state: 'completed', durationMs: 500 },
                    { stage: 'generating', state: 'completed', durationMs: 1500 },
                  ],
                },
              },
            },
          },
        }),
      });
    });

    await page.goto('/chat');
    await page.getByLabel('输入消息').fill('作者意图怎么写？');
    await page.getByRole('button', { name: '发送' }).click();

    const thinking = page.locator('.message-assistant .assistant-thinking').last();
    await expect(thinking).toContainText('已完成思考');
    await expect(thinking).toContainText('用时 2.1 秒');
    await expect(thinking.locator('.lucide-sparkles')).toHaveCount(0);
    const toggle = thinking.locator('.assistant-thinking__toggle');
    await expect(toggle.locator('.lucide-chevron-down')).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(thinking.locator('.assistant-thinking__panel')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(thinking.locator('.assistant-thinking__panel')).toBeVisible();
    await expect(thinking).toContainText('已理解问题');
    await expect(thinking).toContainText('回答已生成');
    await expect(page.locator('.assistant-content')).toHaveText(content);
  });
});
