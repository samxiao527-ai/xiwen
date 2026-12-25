import { expect, test } from '@playwright/test';

test('营销应用壳提供主导航、法律入口且移动端无横向滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('让每一句反馈');
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '页脚导航' })).toBeVisible();
  await expect(page.getByRole('link', { name: '隐私政策', exact: true })).toHaveAttribute('href', '/privacy');
  await expect(page.getByRole('link', { name: '服务条款', exact: true })).toHaveAttribute('href', '/terms');
  await expect(page.getByRole('main')).toBeVisible();

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(hasOverflow).toBe(false);
});

test('首页只描述现有能力且不承诺越界结果', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByText('语言与文学 2021 版评分细则 AI 非官方评估', { exact: true })).toBeVisible();
  await expect(page.getByText('AI 反馈仅供学习参考 不替代教师评价', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);

  const homeText = await page.locator('body').innerText();
  for (const claim of ['官方认证', '等同教师成绩', '保证提分', '99 元', '699 元', '自动续费']) {
    expect(homeText).not.toContain(claim);
  }

  await page.goto('/sample-report');
  await expect(page.locator('.sample-banner')).toContainText('这是一份样例报告（作文为虚构）');
  await expect(page.getByRole('button', { name: '导出 PDF' })).toBeVisible();
  await expect(page.locator('.site-footer')).toContainText('AI 反馈不能替代教师最终评价');

  const sampleText = await page.locator('body').innerText();
  for (const claim of ['官方认证', '等同教师成绩', '保证提分', '99 元', '699 元', '自动续费']) {
    expect(sampleText).not.toContain(claim);
  }
});
