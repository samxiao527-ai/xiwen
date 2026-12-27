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

  test('欢迎区居中排版，品牌标记与圆角示例入口组成轻量任务列表', async ({ page }) => {
    await page.goto('/chat?new=1');

    await expect(page.locator('.chat-greeting')).toHaveCSS('font-size', '38px');
    await expect(page.locator('.chat-greeting')).toHaveCSS('font-weight', '600');
    await expect(page.locator('.chat-empty')).toHaveCSS('text-align', 'center');
    const alignment = await page.evaluate(() => {
      const center = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return rect.left + rect.width / 2;
      };
      const main = document.querySelector('.chat-main')!.getBoundingClientRect();
      return {
        main: main.left + main.width / 2,
        greeting: center('.chat-greeting'),
        eyebrow: center('.chat-empty__eyebrow'),
        examples: center('.chat-empty__examples'),
        composer: center('.chat-composer'),
      };
    });
    for (const value of [alignment.greeting, alignment.eyebrow, alignment.examples, alignment.composer]) {
      expect(Math.abs(value - alignment.main)).toBeLessThanOrEqual(1);
    }
    await expect(page.locator('.chat-intro')).toHaveCount(0);
    await expect(page.locator('.chat-empty__eyebrow')).toContainText('IB 中文 A');
    await expect(page.locator('.matrix-interactive')).toHaveCount(0);
    await expect(page.locator('.chat-examples button')).toHaveCount(4);
    for (const label of ['生成一份 Paper 1 详细报告', '对照标准分析这个段落', '比较多篇作文的共性问题', '结合作品证据回答一个问题']) {
      await expect(page.getByRole('button', { name: label })).toBeVisible();
    }
    await expect(page.locator('.chat-examples')).toHaveCSS('display', 'grid');
    await expect(page.locator('.chat-examples button').first()).toHaveCSS('border-radius', '12px');
    await expect(page.locator('.example-prompt__meta')).toHaveText([
      '逐项拆解结构、立意与论证 · A–C',
      '检查修辞、语境与扣题度 · B/C',
      '汇总高频失分点与改进优先级 · 全维度',
      '定位引文并核对阐释深度 · C/D',
    ]);
    const cards = await page.locator('.chat-examples button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
      }));
    expect(new Set(cards.map((card) => card.left)).size).toBe(2);
    expect(new Set(cards.map((card) => card.top)).size).toBe(2);
    expect(new Set(cards.map((card) => card.height)).size).toBe(1);
    expect(cards[0].top).toBe(cards[1].top);
    expect(cards[0].left).toBeLessThan(cards[1].left);
    expect(cards[2].left).toBe(cards[0].left);
    expect(cards[3].left).toBe(cards[1].left);
    expect(cards[2].top).toBeGreaterThan(cards[0].top);
    expect(cards[2].width).toBe(cards[0].width);
    await expect(page.getByText('展开全部能力')).toHaveCount(0);
    await expect(page.locator('.chat-capability-details')).toHaveCount(0);
  });

  test('390px 时起手卡片单列排布，不产生横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/chat?new=1');

    const cards = page.locator('.chat-examples button');
    await expect(cards).toHaveCount(4);
    const geometry = await cards.evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: Math.round(rect.left), top: Math.round(rect.top), height: Math.round(rect.height) };
      }));
    expect(new Set(geometry.map((card) => card.left)).size).toBe(1);
    expect(new Set(geometry.map((card) => card.top)).size).toBe(4);
    expect(new Set(geometry.map((card) => card.height)).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test('空态没有装饰动画或额外交互停靠点', async ({ page }) => {
    await page.goto('/chat?new=1');

    await expect(page.locator('.matrix-interactive')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '播放 Matrix 动效' })).toHaveCount(0);
    const animationCount = await page.locator('.chat-empty').evaluate((element) =>
      [element, ...element.querySelectorAll('*')].reduce((count, child) => count + child.getAnimations().length, 0));
    expect(animationCount).toBe(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.chat-empty')).toBeVisible();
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
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('font-size', '16px');
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('line-height', '28px');
    await expect(page.locator('.message-assistant .message-content').first()).toHaveCSS('color', 'rgb(15, 15, 15)');
    await expect(page.locator('.message-assistant').first()).toHaveCSS('margin-block-start', '16px');
    await expect(page.locator('.message-user').nth(1)).toHaveCSS('margin-block-start', '32px');
    await expect(page.locator('.message-assistant .assistant-meta').first()).toContainText('IB 中文 A');
    await expect(page.locator('.assistant-meta').first()).not.toContainText('学习助手');
  });

  test('已有本地快捷键状态时 hydration 一致，占位符保持稳定', async ({ page }) => {
    const hydrationErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /hydrat|server rendered HTML|client properties/i.test(message.text())) {
        hydrationErrors.push(message.text());
      }
    });
    await page.addInitScript(() => {
      localStorage.setItem('xiwen:composer-shortcuts-seen', '1');
    });
    await page.goto('/chat?new=1');

    const input = page.getByLabel('输入消息');
    await expect(input).toHaveAttribute('placeholder', '输入问题，或粘贴作文、段落');
    await page.waitForLoadState('networkidle');
    expect(hydrationErrors).toEqual([]);
  });

  test('输入提示在桌面和移动端保持一致', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.goto('/chat?new=1');
    const input = page.getByLabel('输入消息');
    const placeholder = '输入问题，或粘贴作文、段落';

    await expect(input).toHaveAttribute('placeholder', placeholder);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(input).toHaveAttribute('placeholder', placeholder);
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(input).toHaveAttribute('placeholder', placeholder);
  });

  test('白色输入区采用 24px 圆角、200px 高度上限、15px 字体和圆形品牌蓝发送按钮', async ({ page }) => {
    await page.goto('/chat?new=1');
    const input = page.getByLabel('输入消息');
    const send = page.getByRole('button', { name: '发送' });

    await expect(page.locator('.chat-composer')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.chat-composer')).toHaveCSS('border-radius', '24px');
    await expect(input).toHaveCSS('font-size', '15px');
    const layout = await page.locator('.chat-composer').evaluate((composer) => {
      const textarea = composer.querySelector('textarea')!.getBoundingClientRect();
      const toolbar = composer.querySelector('.composer-row')!.getBoundingClientRect();
      return { textareaBottom: textarea.bottom, toolbarTop: toolbar.top };
    });
    expect(layout.textareaBottom).toBeLessThanOrEqual(layout.toolbarTop);
    expect((await page.locator('.chat-composer').boundingBox())!.width).toBe(720);
    await expect(send).toHaveCSS('border-radius', '50%');
    await expect(send).toBeDisabled();
    await input.fill('作者意图怎么写？');
    await expect(send).toBeEnabled();
    await expect(send).toHaveCSS('background-color', 'rgb(99, 102, 241)');
    await expect(send).toHaveCSS('color', 'rgb(255, 255, 255)');

    await input.fill(Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 行`).join('\n'));
    await expect.poll(() => input.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(200);
  });

  test('历史回答保留引用数据、忽略旧摘要并保留按需出处入口', async ({ page }) => {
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

    await expect(page.locator('.assistant-content')).toHaveText('这是已经保存的历史回答。');
    await expect(page.locator('.assistant-thinking-summary')).toHaveCount(0);
    await expect(page.locator('.message-assistant')).not.toContainText('先核对历史问题');
    await expect(page.locator('.reference-list')).toHaveCount(0);
    await expect(page.locator('.reference-chip')).toHaveCount(0);
    await expect(page.getByText('官方评分标准')).toHaveCount(0);
    await expect(page.locator('.citation-dialog')).toBeHidden();
    const trigger = page.getByRole('button', { name: '出处 1：《官方评分标准》第 1 页' });
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText('出处 1');
    await expect(page.locator('.message-citations button')).toHaveCount(6);
    await trigger.click();
    await expect(page.getByRole('dialog', { name: '官方评分标准' })).toBeVisible();
    await expect(page.locator('.citation-dialog')).toContainText('评分标准原文');
    await page.getByRole('button', { name: '关闭出处' }).click();
    await expect(page.locator('.citation-dialog')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('390px 历史出处关闭后恢复焦点且保持消息滚动位置', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const messages = Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      content: `第 ${index + 1} 条历史消息。${'用于形成真实滚动位置的长内容。'.repeat(4)}`,
    }));
    const conversationId = await seedConversation(student.id, {
      messages: [...messages, {
        role: 'assistant', content: '带完整出处的历史回答。',
        citations: [{ chunkId: 'mobile-history', sourceId: 'official', title: '官方评分标准', pageStart: 1, pageEnd: 1, excerpt: '历史出处原文', kind: 'official_rubric' }],
      }],
    });
    await page.goto(`/chat?c=${conversationId}`);

    const scroller = page.locator('.message-scroll');
    const trigger = page.getByRole('button', { name: '出处 1：《官方评分标准》第 1 页' });
    await expect(trigger).toBeVisible();
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await trigger.scrollIntoViewIfNeeded();
    const box = await trigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const scrollTop = await scroller.evaluate((element) => element.scrollTop);

    await trigger.click();
    await expect(page.getByRole('dialog', { name: '官方评分标准' })).toBeVisible();
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop);
    await page.getByRole('button', { name: '关闭出处' }).click();
    await expect(page.locator('.citation-dialog')).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('390px 实时出处 Escape 关闭后恢复焦点且保持消息滚动位置', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const message = `实时回答。${'先说明判断，再联系原文证据和表达效果。'.repeat(30)}`;
    await page.route('**/api/chat', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        conversationId: '11111111-2222-3333-4444-555555555555',
        userMessageId: crypto.randomUUID(), assistantMessageId: crypto.randomUUID(), replayed: false,
        warning: null, message,
        decision: {
          kind: 'reply', message,
          context: { currentObject: null, pendingConfirmation: null, pendingScope: null },
          structured: { qa: { kind: 'answer', claims: [{ text: message, citations: [{ chunkId: 'mobile-live', sourceId: 'official', title: '官方评分标准', pageStart: 1, pageEnd: 1, excerpt: '实时出处原文', kind: 'official_rubric' }] }] } },
        },
      }),
    }));
    await page.goto('/chat?new=1');
    await page.getByLabel('输入消息').fill('请分析这一段。');
    await page.getByRole('button', { name: '发送' }).click();

    const scroller = page.locator('.message-scroll');
    const trigger = page.getByRole('button', { name: '出处 1：《官方评分标准》第 1 页' });
    await expect(trigger).toBeVisible();
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const box = await trigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const scrollTop = await scroller.evaluate((element) => element.scrollTop);

    await trigger.click();
    await expect(page.getByRole('dialog', { name: '官方评分标准' })).toBeVisible();
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop);
    await page.keyboard.press('Escape');
    await expect(page.locator('.citation-dialog')).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrollTop);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('长对话向上滚动后出现回到底部，点击恢复最新回复', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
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

  test('390px 导航与账户菜单的真实点击目标至少 44×44，已下线的清除与导出入口不显示', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/chat?new=1');

    const expectRealTargetSizes = async (selector: string) => {
      const targets = await page.locator(selector).evaluateAll((elements) => elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { label: element.textContent?.trim() || element.getAttribute('aria-label') || element.tagName, width: rect.width, height: rect.height };
      }));
      expect(targets.length).toBeGreaterThan(0);
      for (const target of targets) {
        expect(target.width, `${target.label} width`).toBeGreaterThanOrEqual(44);
        expect(target.height, `${target.label} height`).toBeGreaterThanOrEqual(44);
      }
    };

    const expectUserMenuWithinViewport = async (state: string) => {
      const panel = page.locator('.user-menu-panel');
      await expect(panel).toBeVisible();
      const bounds = await panel.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.x, width: rect.width, right: rect.right, viewport: window.innerWidth };
      });
      const detail = `${state}: ${JSON.stringify(bounds)}`;
      expect(bounds.x, `${detail}: left`).toBeGreaterThanOrEqual(0);
      expect(bounds.right, `${detail}: right`).toBeLessThanOrEqual(bounds.viewport);
    };

    await expect(page.getByRole('button', { name: '课程菜单：析文 · IB 中文 A' })).toHaveCount(0);
    await expectRealTargetSizes('.product-nav__modes a, .product-history-trigger, .user-menu-trigger');
    const horizontalFit = await page.evaluate(() => ({
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      controls: Array.from(document.querySelectorAll('.header-inner, .brand, .product-nav, .product-nav__modes, .product-nav__actions')).map((element) => ({
        selector: element.className,
        width: element.getBoundingClientRect().width,
      })),
    }));
    expect(horizontalFit.scrollWidth, JSON.stringify(horizontalFit)).toBeLessThanOrEqual(horizontalFit.viewport);

    await page.getByRole('button', { name: '账户菜单' }).click();
    await expect(page.getByRole('button', { name: '清除此课程学习记忆' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '导出我的数据' })).toHaveCount(0);
    await expect(page.locator('.user-menu-panel')).not.toContainText('正在准备导出');
    await expectRealTargetSizes('.user-menu-item');
    await expectUserMenuWithinViewport('初始账户面板');
    await page.getByRole('button', { name: '注销账号' }).click();
    await expectRealTargetSizes('.user-menu-confirm button');
    await expectUserMenuWithinViewport('确认状态账户面板');
  });

  test('账户菜单不再提供清除课程学习记忆或导出数据', async ({ page }) => {
    await page.goto('/chat?new=1');

    await page.getByRole('button', { name: '账户菜单' }).click();
    const panel = page.locator('.user-menu-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: '清除此课程学习记忆' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '确认清除学习记忆' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '导出我的数据' })).toHaveCount(0);
    await expect(panel).not.toContainText('正在准备导出');
    await expect(panel.getByRole('button', { name: '注销账号' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '退出' })).toBeVisible();
  });
});
