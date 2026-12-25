import { defineConfig } from '@playwright/test';
import nextEnv from '@next/env';

Object.assign(process.env, { NODE_ENV: 'test' });
nextEnv.loadEnvConfig(process.cwd());

// —— 可选测试环境覆盖（仅当对应变量存在时才生效；默认行为不变）——
// webServer 以 next dev 启动，应用侧会自行加载 .env.local（可能指向生产 Supabase/真实模型）。
// 以下覆盖在 loadEnvConfig 之后写入 process.env，子进程（dev server）与测试代码均继承，
// 且 Next 的 env 加载不会覆盖已存在的进程变量，因此覆盖能稳定生效。
// 未设置这些变量时，本文件与改动前行为完全一致，其他组正在使用的默认 e2e 配置不受影响。
// 语义与 scripts/env.ts 的 TEST_<KEY> 覆盖一致；详见 .env.example 与 README「离线/在线验收口径」。
if (process.env.E2E_SUPABASE_URL) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.E2E_SUPABASE_URL;
}
if (process.env.E2E_SUPABASE_ANON_KEY) {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.E2E_SUPABASE_ANON_KEY;
}
if (process.env.E2E_SUPABASE_SERVICE_ROLE_KEY) {
  process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
}
if (process.env.TEST_GRADING_MODEL) {
  process.env.GRADING_MODEL = process.env.TEST_GRADING_MODEL;
}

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
