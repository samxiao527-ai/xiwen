import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login, seedConversation } from './helpers';

async function computed(page: import('@playwright/test').Page, selector: string, properties: string[]) {
  return page.locator(selector).first().evaluate((element, names) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, properties);
}

async function expectCssValue(page: import('@playwright/test').Page, selector: string, property: string, value: string) {
  const expected = await page.evaluate((input) => {
    const probe = document.createElement('div');
    probe.style.display = 'none';
    probe.style.setProperty(input.property, input.value);
    document.body.append(probe);
    const resolved = getComputedStyle(probe).getPropertyValue(input.property);
    probe.remove();
    return resolved;
  }, { property, value });
  await expect(page.locator(selector).first()).toHaveCSS(property, expected);
}

test.describe('DSH 风格侧栏与聊天界面', () => {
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

    const bodyStyle = await computed(page, 'body', ['font-size', 'line-height', 'font-family']);
    await expectCssValue(page, 'body', 'background-color', 'var(--color-canvas)');
    expect(bodyStyle['font-size']).toBe('16px');
    expect(bodyStyle['line-height']).toBe('25.6px');
    expect(bodyStyle['font-family']).toContain('PingFang SC');

    const headerStyle = await computed(page, '.site-header', ['height', 'box-shadow']);
    expect(headerStyle.height).toBe('64px');
    await expectCssValue(page, '.site-header', 'background-color', 'rgb(255 255 255 / 88%)');
    await expectCssValue(page, '.site-header', 'border-bottom-color', 'var(--color-border)');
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

    const sidebarStyle = await computed(page, '.conversation-sidebar', ['width']);
    expect(sidebarStyle.width).toBe('280px');
    await expectCssValue(page, '.conversation-sidebar', 'background-color', '#f9fafb');
    await expectCssValue(page, '.conversation-sidebar', 'border-right-color', 'rgb(0 0 0 / 12%)');
    const itemStyle = await computed(page, '.conversation-item', ['background-color', 'border-radius']);
    expect(itemStyle['background-color']).toBe('rgba(0, 0, 0, 0)');
    expect(itemStyle['border-radius']).toBe('12px');
    await expect(page.locator('.conversation-sidebar .conversation-item[aria-current="true"]')).toHaveCount(0);
    await expect(page.locator('.conversation-sidebar .conversation-item').first()).toHaveCSS('height', '32px');
    const sidebarLefts = await page.evaluate(() => ({
      label: document.querySelector('.chat-sidebar-section-label')?.getBoundingClientRect().left,
      title: document.querySelector('.conversation-sidebar .conversation-title')?.getBoundingClientRect().left,
    }));
    if (sidebarLefts.label === undefined || sidebarLefts.title === undefined) throw new Error('未找到侧栏分组标题或会话标题');
    expect(Math.abs(sidebarLefts.label - sidebarLefts.title)).toBeLessThanOrEqual(1);
    await expect(page.locator('.conversation-sidebar').getByText('归档', { exact: false })).toHaveCount(0);

    await page.getByRole('button', { name: '收起历史' }).click();
    await expect(page.locator('.conversation-sidebar')).toHaveCSS('width', '56px');
    await expect(page.getByRole('button', { name: '展开历史' })).toBeVisible();

    await page.getByRole('button', { name: '搜索会话' }).click();
    const search = page.getByRole('searchbox', { name: '搜索会话' });
    await expect(search).toBeFocused();
    await search.fill('不存在的会话名称');
    await expect(page.locator('.conversation-sidebar .sidebar-empty')).toContainText('无匹配会话');
    await search.press('Escape');
    await expect(search).toHaveCount(0);
    await expect(page.locator('.conversation-sidebar .conversation-item', { hasText: 'Paper 1 分析' })).toBeVisible();

    await expect(page.getByText('你可以这样开始')).toBeVisible();
    await expect(page.locator('.chat-examples button')).toHaveCount(4);
  });

  test('长会话标题悬停时按 DSH 传送带滚动，移出后复位', async ({ page }) => {
    await seedConversation(student.id, {
      title: '一个足够长的会话标题，用来验证悬停时的传送带滚动效果以及移出后的复位行为。',
      messages: [],
    });
    await page.goto('/chat');

    const row = page.locator('#conversation-sidebar .conversation-entry').first();
    const title = row.locator('.conversation-title');
    await expect(title).not.toHaveAttribute('data-marquee');
    await row.hover();
    await expect(title).toHaveAttribute('data-marquee');

    const metrics = await title.evaluate((element) => ({
      range: Number.parseFloat(element.style.getPropertyValue('--conversation-marquee-range')),
      duration: Number.parseFloat(element.style.getPropertyValue('--conversation-marquee-duration')),
      textOverflow: getComputedStyle(element).textOverflow,
      animation: element.firstElementChild ? getComputedStyle(element.firstElementChild).animationName : '',
    }));
    expect(metrics.range).toBeGreaterThan(8);
    expect(metrics.duration).toBe(Math.round(metrics.range / 0.03));
    expect(metrics.textOverflow).toBe('clip');
    expect(metrics.animation).toBe('conversation-marquee-travel');

    await page.mouse.move(900, 300);
    await expect(title).not.toHaveAttribute('data-marquee');
    await expect(title).toHaveCSS('text-overflow', 'ellipsis');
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

    const userBubble = await computed(page, '.message-user .message-content', ['border-radius']);
    await expectCssValue(page, '.message-user .message-content', 'background-color', 'var(--color-user-bubble)');
    expect(userBubble['border-radius']).toBe('16px 16px 4px');
    await expectCssValue(page, '.message-user .message-content', 'border-color', 'var(--color-border)');

    const avatar = await computed(page, '.ai-avatar', ['width', 'height', 'border-radius']);
    expect(avatar.width).toBe('32px');
    expect(avatar.height).toBe('32px');
    expect(avatar['border-radius']).toBe('8px');
    await expectCssValue(page, '.ai-avatar', 'background-color', 'var(--color-surface-subtle)');
    await expect(page.locator('.message-assistant .message-content')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    const input = page.getByLabel('输入消息');
    await expect(input).toHaveAttribute('placeholder', '输入问题，或粘贴作文、段落');
    await expect(page.locator('.chat-composer-area')).not.toContainText('可拖拽文件到此处');
    await expect(page.locator('.chat-composer-area')).not.toContainText('TXT、MD、DOCX、PDF');

    const sendButton = page.locator('.chat-composer .button[type="submit"]');
    await expect(sendButton).toBeDisabled();
    await expect(sendButton).toHaveCSS('background-color', 'rgb(226, 232, 240)');
    await input.fill('作者意图怎么写？');
    await expect(sendButton).toBeEnabled();
    await expect(sendButton).toHaveCSS('background-color', 'rgb(99, 102, 241)');

    await expect(page.getByRole('button', { name: '快捷键说明' })).toHaveCount(0);
    await expect(page.locator('#chat-input-hint')).toHaveText('Enter 发送，Shift + Enter 换行');
    await expect(input).toHaveAttribute('aria-describedby', 'chat-input-hint');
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
          assistantMessageId: crypto.randomUUID(),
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
