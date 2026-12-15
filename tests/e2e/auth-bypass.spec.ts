import { expect, test } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// 自包含旁路 e2e：spec 把项目源码克隆到临时目录（node_modules 用 APFS clonefile
// 复制，package-lock.json 一并复制以定位 Turbopack workspace root），
// 以 AUTH_BYPASS=1 在其中启动一台 3100 端口的 dev 服务器。
// 原因：Next 16 单项目只允许一台 next dev（已有 3000 端口 dev 服务器时
// 同目录无法再启动）；软链 node_modules 会被 Turbopack 拒绝
//（workspace root 之外的文件不编译）。不读写真实 .env*。
// 注意：Next 16 dev 会把 request.nextUrl.origin 规范化到 localhost，
// 因此 BASE 统一使用 localhost，重定向后的 URL 才一致。
// 仅在运行环境显式设置 AUTH_BYPASS=1 时执行：
//   AUTH_BYPASS=1 npx playwright test tests/e2e/auth-bypass.spec.ts
const ENABLED = process.env.AUTH_BYPASS === '1';
const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const WORK_DIR = join(tmpdir(), `auth-bypass-e2e-${process.pid}`);

// 内联本地 Supabase 配置（supabase start 公开开发默认值），不读写 .env*。
const INLINE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU',
  NEXT_PUBLIC_SITE_URL: BASE,
};

test.skip(!ENABLED, '需显式 AUTH_BYPASS=1（spec 自起 3100 端口旁路服务器）');
test.setTimeout(90_000);

let server: ChildProcess | null = null;
let serverLog = '';

function copyDir(source: string, target: string) {
  try {
    // APFS clonefile：秒级、零额外磁盘占用；跨卷失败时回退普通复制。
    execFileSync('cp', ['-RLc', source, target], { stdio: 'pipe' });
  } catch {
    execFileSync('cp', ['-RL', source, target], { stdio: 'pipe' });
  }
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  rmSync(WORK_DIR, { recursive: true, force: true });
  mkdirSync(WORK_DIR, { recursive: true });
  for (const entry of ['src', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs', 'next-env.d.ts']) {
    cpSync(resolve(process.cwd(), entry), join(WORK_DIR, entry), { recursive: true });
  }
  copyDir(resolve(process.cwd(), 'node_modules'), join(WORK_DIR, 'node_modules'));

  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(PORT)], {
    cwd: WORK_DIR,
    env: { ...process.env, ...INLINE_ENV, AUTH_BYPASS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (chunk: Buffer) => {
    serverLog = (serverLog + chunk.toString()).slice(-4000);
  });
  server.stderr?.on('data', (chunk: Buffer) => {
    serverLog = (serverLog + chunk.toString()).slice(-4000);
  });
  const deadline = Date.now() + 120_000;
  try {
    while (Date.now() < deadline) {
      if (server.exitCode !== null) break;
      try {
        // 不跟随重定向：就绪探针不带 cookie，跟随会被首页↔旁路路由的 307 链套住。
        const res = await fetch(BASE, { redirect: 'manual' });
        if (res.status > 0) return;
      } catch {
        // 尚未就绪
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`旁路 dev 服务器未在 120s 内就绪（exit=${server.exitCode}）：\n${serverLog}`);
  } catch (error) {
    server?.kill('SIGTERM');
    server = null;
    throw error;
  }
});

test.afterAll(() => {
  server?.kill('SIGTERM');
  server = null;
  rmSync(WORK_DIR, { recursive: true, force: true });
});

test('AUTH_BYPASS=1 + 本机 host：未登录聊天页直接渲染工作区与账户入口', async ({ page }) => {
  await page.goto(BASE + '/chat');
  await expect(page).toHaveURL(`${BASE}/chat`);
  await expect(page.getByLabel('对话工作区')).toBeVisible();
  await expect(page.getByRole('button', { name: '账户菜单' })).toBeVisible();

  // 服务端登录已把 Supabase 会话写入该浏览器。
  const cookies = await page.context().cookies(BASE);
  expect(cookies.some((cookie) => /^sb-.+-auth-token/.test(cookie.name))).toBe(true);
});

test('旁路会话是真实 Supabase 会话：受保护页面不再要求登录', async ({ page }) => {
  await page.goto(BASE + '/ask');
  // 匿名时会被代理重定向到独立登录页；旁路会话下直达聊天工作区。
  await expect(page).toHaveURL(`${BASE}/chat`);
  await expect(page).not.toHaveURL(/auth=required/);
  await expect(page.getByLabel('对话工作区')).toBeVisible();
});

test('不同浏览器各自建立独立 Supabase 用户会话，互不影响', async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  try {
    const pageA = await contextA.newPage();
    await pageA.goto(BASE + '/chat');
    await expect(pageA.getByLabel('对话工作区')).toBeVisible();

    const pageB = await contextB.newPage();
    await pageB.goto(BASE + '/chat');
    await expect(pageB.getByLabel('对话工作区')).toBeVisible();

    const [cookiesA, cookiesB] = await Promise.all([contextA.cookies(BASE), contextB.cookies(BASE)]);
    const sessionA = cookiesA.find((cookie) => /^sb-.+-auth-token/.test(cookie.name));
    const sessionB = cookiesB.find((cookie) => /^sb-.+-auth-token/.test(cookie.name));
    expect(sessionA).toBeDefined();
    expect(sessionB).toBeDefined();
    // 两次独立登录各自签发不同令牌，而非共享全局会话。
    expect(sessionA!.value).not.toBe(sessionB!.value);

    // 浏览器 A 退出后再次访问聊天页会重新登录（固定演示账号）；浏览器 B 的会话不受影响。
    await pageA.getByRole('button', { name: '账户菜单' }).click();
    await pageA.getByRole('button', { name: '退出' }).click();
    await expect(pageA.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await pageA.goto(BASE + '/chat');
    await expect(pageA.getByLabel('对话工作区')).toBeVisible();
    await pageB.reload();
    await expect(pageB.getByLabel('对话工作区')).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
