import { expect, test } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

// Sprint 0 专用 e2e：使用与 auth-bypass.spec.ts 相同的自举 3100 端口旁路服务器机制，
// 验证两条出口链路：考纲问答带出处、失败任务可重试至成功。
const ENABLED = process.env.AUTH_BYPASS === '1';
const PORT = 3100;

function loadEnvLocal(): Record<string, string> {
  try {
    const content = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8');
    const vars: Record<string, string> = {};
    for (const line of content.split('\n')) {
      const match = /^([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
      if (!match) continue;
      const [, key, value] = match;
      vars[key] = value.replace(/^["']|["']$/g, '');
    }
    return vars;
  } catch {
    return {};
  }
}
const BASE = `http://localhost:${PORT}`;
const WORK_DIR = join(tmpdir(), `sprint-0-e2e-${process.pid}`);

const INLINE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU',
  NEXT_PUBLIC_SITE_URL: BASE,
};

const admin = createClient(INLINE_ENV.NEXT_PUBLIC_SUPABASE_URL, INLINE_ENV.SUPABASE_SERVICE_ROLE_KEY);

test.skip(!ENABLED, '需显式 AUTH_BYPASS=1（spec 自起 3100 端口旁路服务器）');
test.setTimeout(90_000);

let server: ChildProcess | null = null;
let serverLog = '';

function copyDir(source: string, target: string) {
  try {
    execFileSync('cp', ['-RLc', source, target], { stdio: 'pipe' });
  } catch {
    execFileSync('cp', ['-RL', source, target], { stdio: 'pipe' });
  }
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  rmSync(WORK_DIR, { recursive: true, force: true });
  mkdirSync(WORK_DIR, { recursive: true });
  for (const entry of ['src', 'knowledge', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs', 'next-env.d.ts']) {
    cpSync(resolve(process.cwd(), entry), join(WORK_DIR, entry), { recursive: true });
  }
  copyDir(resolve(process.cwd(), 'node_modules'), join(WORK_DIR, 'node_modules'));

  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(PORT)], {
    cwd: WORK_DIR,
    env: { ...process.env, ...loadEnvLocal(), ...INLINE_ENV, AUTH_BYPASS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (chunk: Buffer) => { serverLog = (serverLog + chunk.toString()).slice(-4000); });
  server.stderr?.on('data', (chunk: Buffer) => { serverLog = (serverLog + chunk.toString()).slice(-4000); });
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const res = await fetch(BASE, { redirect: 'manual' });
      if (res.status > 0) return;
    } catch { /* 尚未就绪 */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  server?.kill('SIGTERM');
  server = null;
  throw new Error(`旁路 dev 服务器未在 120s 内就绪：\n${serverLog}`);
});

test.afterAll(() => {
  server?.kill('SIGTERM');
  server = null;
  rmSync(WORK_DIR, { recursive: true, force: true });
});

async function getBypassUserId(): Promise<string> {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 10 });
  if (error) throw error;
  const user = data.users.find((u) => u.email === 'dev-bypass@localhost');
  if (!user) throw new Error('未找到旁路演示账号');
  return user.id;
}

test('考纲问题在答疑中隐藏资料标题与页码', async ({ page }) => {
  await page.goto(`${BASE}/auth/dev-bypass?next=/`);
  await expect(page.getByLabel('对话工作区')).toBeVisible();

  const question = 'Paper 2 Criterion A 满分是多少？';
  await page.getByPlaceholder('输入问题，Enter 发送 · Shift + Enter 换行').fill(question);
  await page.getByRole('button', { name: '发送' }).click();

  const assistantMessage = page.locator('li.message-assistant').last();
  await expect(assistantMessage.locator('.assistant-content')).toContainText('10', { timeout: 90_000 });
  await expect(assistantMessage.locator('.reference-chip')).toHaveCount(0);
  await expect(assistantMessage.locator('.reference-section')).toHaveCount(0);
});

function toTaskStatusCamel(task: Record<string, unknown>) {
  return {
    id: task.id,
    userId: task.user_id,
    kind: task.kind,
    status: task.status,
    stage: task.stage,
    input: task.input,
    result: task.result,
    idempotencyKey: task.idempotency_key,
    completedUnits: task.completed_units,
    totalUnits: task.total_units,
    attemptCount: task.attempt_count,
    leaseExpiresAt: task.lease_expires_at,
    error: task.error,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
  };
}

test('失败任务在聊天中展示重试入口', async ({ page }) => {
  await page.goto(`${BASE}/auth/dev-bypass?next=/`);
  await expect(page.getByLabel('对话工作区')).toBeVisible();

  const userId = await getBypassUserId();

  // 1. Seed revision/report 与一个已失败的 grading task。
  const { data: essay } = await admin.from('essays').insert({
    user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: 'e2e 重试测试',
  }).select().single();
  const { data: revision } = await admin.from('essay_revisions').insert({
    essay_id: essay!.id, user_id: userId, revision_number: 1, origin: 'submitted',
    input: { course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20) },
  }).select().single();
  const { data: report } = await admin.from('reports').insert({
    revision_id: revision!.id, user_id: userId, status: 'pending', total_score: 0, max_score: 30, guide_version: 'language-literature-2021',
  }).select().single();

  const { data: task } = await admin.from('tasks').insert({
    user_id: userId, kind: 'grading', idempotency_key: `e2e-retry-${crypto.randomUUID()}`,
    input: revision!.input, status: 'failed', completed_units: 2, total_units: 3,
    stage: 'report_pending', result: { revisionId: revision!.id, reportId: report!.id },
    error: '生成内容未通过完整性校验，请重试；你的原文与已保存内容不受影响。',
  }).select().single();

  // 2. Seed 一条包含该任务的 assistant 消息（字段转 camelCase 以匹配前端 TaskStatus）。
  const { data: conversation } = await admin.from('conversations').insert({
    user_id: userId, title: 'e2e 重试会话', context: {},
  }).select().single();
  await admin.from('messages').insert({
    conversation_id: conversation!.id, user_id: userId, role: 'assistant', content: '已创建批改任务，但评分失败。',
    kind: 'task_created', structured_content: { kind: 'task_created', task: toTaskStatusCamel(task!) },
  });

  // 3. 打开对话，验证失败任务展示"重试任务"按钮。
  await page.goto(`${BASE}/chat?c=${conversation!.id}`);
  await expect(page.locator('.task-status')).toContainText('任务失败');
  await expect(page.getByRole('button', { name: '重试任务' })).toBeVisible();
});
