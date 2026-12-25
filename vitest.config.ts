import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      'server-only': path.resolve(import.meta.dirname, 'tests/server-only.ts'),
    },
  },
  test: {
    environment: 'node',
    // 三组测试在同一进程、同一报告运行，本配置不做结构重构；分组入口见 package.json：
    // - tests/unit        纯离线：不访问网络 / Supabase / 真实模型
    //   （verify:offline = lint + typecheck + test:unit，可随时运行）
    // - tests/integration 依赖本地 Supabase（npx supabase start）；环境未就绪时测试内部自行 skipIf
    // - tests/security    API/注入类安全用例，同样依赖本地 Supabase
    //   （verify:online = test:integration + test:security + e2e + acceptance:live）
    // 分组隔离只由 npm scripts 的路径过滤实现，保持本配置与既有测试行为不变。
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts', 'tests/security/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
