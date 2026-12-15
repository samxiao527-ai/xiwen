import { defineConfig } from '@playwright/test';
import nextEnv from '@next/env';

Object.assign(process.env, { NODE_ENV: 'test' });
nextEnv.loadEnvConfig(process.cwd());

const baseURL = 'http://127.0.0.1:3000';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
    },
    {
      // 移动视口补充：只跑可复核作文组 fixtures 的真实任务流程。
      // 既有 spec 不进入本项目，避免全量翻倍；report-mobile 等自带
      // setViewportSize 的手动用例维持原样（不被重复运行，也不受影响）。
      name: 'mobile',
      testMatch: 'chat-analysis-group.spec.ts',
      use: {
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: {
    command: 'npm run dev -- --hostname 127.0.0.1 --port 3000',
    url: `${baseURL}/sample-report`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
