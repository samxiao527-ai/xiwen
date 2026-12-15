import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedConversation } from './helpers';

async function computed(page: import('@playwright/test').Page, selector: string, properties: string[]) {
  return page.locator(selector).first().evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, properties);
}

test.describe('Kimi 风格聊天界面', () => {
  let student: { id: string; email: string };

  test.beforeEach(async ({ page }) => {
    student = await createStudent();
    await login(page, student.email, student.password);
  });

  test.afterEach(async () => {
    await deleteStudent(student.id);
  });

  test('token、顶栏、侧栏与空态符合规范', async ({ page }) => {
    await seedConversation(student.id, { title: 'Paper 1 分析', messages: [] });
    await page.goto('/chat');

    const bodyStyle = await computed(page, 'body', ['background-color', 'font-size', 'line-height', 'font-family']);
    expect(bodyStyle['background-color']).toBe('rgb(248, 250, 252)');
    expect(bodyStyle['font-size']).toBe('16px');
    expect(bodyStyle['line-height']).toBe('25.6px');
    expect(bodyStyle['font-family']).toContain('PingFang SC');

    const headerStyle = await computed(page, '.site-header', ['height', 'background-color', 'border-bottom-color', 'box-shadow']);
    expect(headerStyle.height).toBe('56px');
    expect(headerStyle['background-color']).toBe('rgb(255, 255, 255)');
    expect(headerStyle['border-bottom-color']).toBe('rgb(226, 232, 240)');
    expect(headerStyle['box-shadow']).toBe('none');

    await expect(page.getByRole('navigation', { name: '核心功能' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '作文批改' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '继续答疑' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '样例报告' })).toHaveCount(0);
    await expect(page.locator('.site-header').getByText(student.email)).toBeHidden();
    await page.getByRole('button', { name: '账户菜单' }).click();
    await expect(page.getByText(student.email)).toBeVisible();
    await expect(page.getByRole('button', { name: '退出' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(student.email)).toBeHidden();

    const sidebarStyle = await computed(page, '.conversation-sidebar', ['width', 'background-color', 'border-left-color']);
    expect(sidebarStyle.width).toBe('260px');
    expect(sidebarStyle['background-color']).toBe('rgb(255, 255, 255)');
    expect(sidebarStyle['border-left-color']).toBe('rgb(226, 232, 240)');
    const itemStyle = await computed(page, '.conversation-item', ['background-color', 'border-radius']);
    expect(itemStyle['background-color']).toBe('rgb(255, 255, 255)');
    expect(itemStyle['border-radius']).toBe('8px');
    await expect(page.locator('.conversation-sidebar .conversation-item[aria-current="true"]')).toHaveCount(0);

    await page.getByRole('button', { name: '收起历史' }).click();
    await expect(page.locator('.conversation-sidebar')).toHaveCSS('width', '48px');
    await expect(page.getByRole('button', { name: '展开历史' })).toBeVisible();

    await expect(page.getByText('你可以这样开始')).toBeVisible();
    await expect(page.locator('.chat-examples button')).toHaveCount(4);
  });

  test('消息气泡、附件弹层与快捷键提示符合规范', async ({ page }) => {
    const conversationId = await seedConversation(student.id, {
      title: '消息样式',
      messages: [
        { role: 'user', content: '请分析这段 Paper 1。' },
        { role: 'assistant', content: '可以。先看作者如何通过意象组织论证。' },
      ],
    });
    await page.goto(`/chat?c=${conversationId}`);

    const userBubble = await computed(page, '.message-user .message-content', ['background-color', 'border-radius', 'border-color']);
    expect(userBubble['background-color']).toBe('rgb(240, 237, 253)');
    expect(['12px 12px 4px 12px', '12px 12px 4px']).toContain(userBubble['border-radius']);
    expect(userBubble['border-color']).toBe('rgba(0, 0, 0, 0)');

    const avatar = await computed(page, '.ai-avatar', ['width', 'height', 'border-radius', 'background-color']);
    expect(avatar.width).toBe('32px');
    expect(avatar.height).toBe('32px');
    expect(avatar['border-radius']).toBe('8px');
    expect(avatar['background-color']).toBe('rgb(238, 242, 255)');
    await expect(page.locator('.message-assistant .message-content')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    const input = page.getByLabel('输入消息');
    await expect(input).toHaveAttribute('placeholder', '输入问题，Enter 发送 · Shift + Enter 换行');
    await expect(page.locator('.chat-composer-area')).not.toContainText('可拖拽文件到此处');
    await expect(page.locator('.chat-composer-area')).not.toContainText('TXT、MD、DOCX、PDF');

    const sendButton = page.locator('.chat-composer .button[type="submit"]');
    await expect(sendButton).toBeDisabled();
    await expect(sendButton).toHaveCSS('background-color', 'rgba(100, 116, 139, 0.4)');
    await input.fill('作者意图怎么写？');
    await expect(sendButton).toBeEnabled();
    await expect(sendButton).toHaveCSS('background-color', 'rgb(79, 70, 229)');

    await page.getByRole('button', { name: '快捷键说明' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('Enter 发送');
    await page.getByRole('button', { name: '附件' }).click();
    await expect(page.locator('[data-attach-popover]')).toContainText('TXT、MD、DOCX、PDF');
    await expect(page.locator('[data-attach-popover]')).toContainText('拖拽文件');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-attach-popover]')).toBeHidden();
  });

  test('服务端警告在桌面和移动端均可见', async ({ page }) => {
    await page.route('**/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          assistantMessageId: 'aaaaaaaa-0000-0000-0000-000000000002',
          message: '收到。',
          warning: '记忆服务暂时不可用，本次回复不受影响。',
          decision: { kind: 'reply', message: '收到。', context: { currentObject: null, pendingConfirmation: null, pendingScope: null } },
        }),
      });
    });
    await page.goto('/chat');
    await page.getByLabel('输入消息').fill('测试警告');
    await page.getByLabel('输入消息').press('Enter');

    const notice = page.locator('.workspace-notice');
    await expect(notice).toContainText('记忆服务暂时不可用');
    await expect(notice).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(notice).toBeVisible();
  });

  test('390px 移动布局无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedConversation(student.id, {
      title: '移动端 Paper 1',
      messages: [
        { role: 'user', content: '这段分析如何更紧扣题目？' },
        { role: 'assistant', content: '先明确比较对象，再让每段结尾回扣题目。' },
      ],
    });
    await page.goto('/chat');

    await expect(page.getByRole('button', { name: '记录' })).toBeVisible();
    await expect(page.getByRole('button', { name: '账户菜单' })).toBeVisible();
    await expect(page.getByRole('button', { name: '附件' })).toBeVisible();
    await expect(page.locator('.chat-composer')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
