import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login } from './helpers';

// 可访问性：普通 assistant 回复到达需要 polite live region 播报，
// 否则读屏用户无法感知新回复（任务进度条另有 role=status，不在此重复刷屏）。
const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

test.describe('回复到达可访问播报', () => {
  test('新 assistant 回复到达时 polite 播报更新，且播报对视觉隐藏', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      let count = 0;
      await page.route('**/api/chat', (route) => {
        count += 1;
        const message = count === 1 ? '收到，第一条回复。' : '收到，第二条回复。';
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            conversationId: '11111111-2222-3333-4444-555555555555',
            userMessageId: `aaaaaaaa-0000-0000-0000-00000000000${count}`,
            assistantMessageId: `bbbbbbbb-0000-0000-0000-00000000000${count}`,
            replayed: false, warning: null, message,
            decision: { kind: 'reply', message, context: EMPTY_CONTEXT },
          }),
        });
      });

      await page.goto('/chat');
      const input = page.getByLabel('输入消息');
      const announcement = page.getByRole('status', { name: '最新回复' });

      await input.fill('作者意图怎么写？');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(announcement).toHaveText('析文回复了新消息（第 1 条）');

      // 播报区域对视觉隐藏（1px 裁剪），只服务读屏。
      const box = await announcement.boundingBox();
      expect(box?.width ?? 999).toBeLessThanOrEqual(2);
      expect(box?.height ?? 999).toBeLessThanOrEqual(2);

      await input.fill('结构应该怎么安排？');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(announcement).toHaveText('析文回复了新消息（第 2 条）');
    } finally {
      await deleteStudent(student.id);
    }
  });
});
