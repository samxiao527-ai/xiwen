import { expect, test } from '@playwright/test';
import { adminClient, createStudent, deleteStudent, login, seedConversation, seedReport } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

async function seedMemoryRows(userId: string, essayId: string) {
  const admin = adminClient();
  const { data: preference } = await admin.from('learning_memories').insert({
    user_id: userId, kind: 'explicit', category: 'preference', content: '我的默认级别是 HL',
  }).select().single();
  const { data: trait } = await admin.from('learning_memories').insert({
    user_id: userId, kind: 'analytic', category: 'writing_trait',
    content: '主体段常以手法罗列开头，意义评价滞后',
    valid_from: '2026-10-18T00:00:00Z', valid_to: '2026-11-17T00:00:00Z',
  }).select().single();
  await admin.from('memory_sources').insert({ memory_id: trait!.id, user_id: userId, essay_id: essayId });
  const { data: track } = await admin.from('learning_memories').insert({
    user_id: userId, kind: 'explicit', category: 'learning_track', content: '每周练习两篇 Paper 1',
  }).select().single();
  return { preferenceId: preference!.id as string, traitId: trait!.id as string, trackId: track!.id as string };
}

async function memoryListPayload(userId: string) {
  const { data } = await adminClient().from('learning_memories').select('*, sources:memory_sources(*)').eq('user_id', userId);
  return (data ?? []).map((row) => ({
    id: row.id,
    userId,
    kind: row.kind,
    category: row.category,
    content: row.content,
    status: row.status,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    sourceTaskId: row.source_task_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sources: (row.sources ?? []).map((source: Record<string, unknown>) => ({
      id: source.id,
      memoryId: source.memory_id,
      userId: source.user_id,
      essayId: source.essay_id,
      revisionId: source.revision_id,
      createdAt: source.created_at,
    })),
  }));
}

test.describe('学习记忆管理', () => {
  test('分类展示、来源标识与跨对话预填建议（来自真实记忆数据）', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      await seedMemoryRows(student.id, fixture.essayId);
      const memories = await memoryListPayload(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [{
          role: 'assistant',
          content: '我记住了这些内容。',
          structuredContent: { kind: 'memory_result', context: EMPTY_CONTEXT, memories },
        }],
      });

      // 另一个对话里请求批改：协调器返回来自记忆的级别预填建议。
      await page.route('**/api/chat', async (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          conversationId, userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000b1', assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000b2',
          replayed: false, warning: null,
          message: '已按长期记忆中的默认级别 HL 预填；如需更正，直接告诉我“改成 SL/HL”即可。\n批改任务已开始（当前阶段：revision_saved）。',
          decision: {
            kind: 'task_created', context: EMPTY_CONTEXT,
            suggestions: [{ field: 'level', value: 'HL', source: 'memory' }],
            task: {
              id: '22222222-3333-4444-5555-666666666666', userId: student.id, kind: 'grading', status: 'running', stage: 'revision_saved',
              input: {}, result: {}, idempotencyKey: 'k', completedUnits: 1, totalUnits: 3, attemptCount: 1, leaseExpiresAt: null, error: null,
              createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:00:01.000Z',
            },
          },
        }),
      }));

      await page.goto(`/chat?c=${conversationId}`);
      const manager = page.locator('.memory-manager');
      await expect(manager).toBeVisible();
      // 三个分类分组。
      await expect(manager.locator('.memory-group h3')).toHaveText(['学习偏好', '写作特点', '学习轨迹']);
      await expect(manager).toContainText('我的默认级别是 HL');
      await expect(manager).toContainText('主体段常以手法罗列开头，意义评价滞后');
      // 来源标识：明确记忆来自用户本人，分析记忆带来源作文。
      await expect(manager.locator('.memory-item', { hasText: '我的默认级别是 HL' })).toContainText('你告诉我的');
      await expect(manager.locator('.memory-item', { hasText: '意义评价滞后' })).toContainText('来自分析');
      await expect(manager.locator('.memory-item', { hasText: '意义评价滞后' })).toContainText('来源 · 1 篇作文');
      await expect(manager.locator('.memory-item', { hasText: '意义评价滞后' })).toContainText('2026-10-18 至 2026-11-17');

      // 跨对话使用：预填建议可见且可更正。
      await page.getByLabel('输入消息').fill('帮我批改这篇 Paper 2');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(page.locator('.slot-suggestion')).toContainText('已按长期记忆中的默认级别 HL 预填');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('修改记忆分类与内容（真实 PATCH API），界面与数据一致', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      const { preferenceId } = await seedMemoryRows(student.id, fixture.essayId);
      const memories = await memoryListPayload(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [{ role: 'assistant', content: '我记住了这些内容。', structuredContent: { kind: 'memory_result', context: EMPTY_CONTEXT, memories } }],
      });
      await page.goto(`/chat?c=${conversationId}`);

      const item = page.locator('.memory-item', { hasText: '我的默认级别是 HL' });
      await item.getByRole('button', { name: '修改' }).click();
      const form = page.locator('.memory-edit-form');
      await form.getByLabel('记忆分类').selectOption('learning_track');
      await form.getByLabel('记忆内容').fill('我的默认级别是 SL');
      await form.getByRole('button', { name: '保存修改' }).click();

      await expect(page.locator('.memory-manager')).toContainText('我的默认级别是 SL');
      const { data: row } = await adminClient().from('learning_memories').select('category, content').eq('id', preferenceId).single();
      expect(row!.category).toBe('learning_track');
      expect(row!.content).toBe('我的默认级别是 SL');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('逐条删除不影响作文与报告', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      await seedMemoryRows(student.id, fixture.essayId);
      const memories = await memoryListPayload(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [{ role: 'assistant', content: '我记住了这些内容。', structuredContent: { kind: 'memory_result', context: EMPTY_CONTEXT, memories } }],
      });
      await page.goto(`/chat?c=${conversationId}`);

      const item = page.locator('.memory-item', { hasText: '意义评价滞后' });
      await item.getByRole('button', { name: '删除', exact: true }).click();
      await item.getByRole('button', { name: '确认删除' }).click();
      await expect(page.locator('.memory-manager')).not.toContainText('意义评价滞后');

      // 作文与报告未被连带删除。
      await page.goto(`/reports/${fixture.reportId}`);
      await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
      const { count } = await adminClient().from('essays').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(count).toBe(1);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('全部清除需要双确认；清除记忆不动学习档案', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const fixture = await seedReport(student.id);
      await seedMemoryRows(student.id, fixture.essayId);
      const memories = await memoryListPayload(student.id);
      const conversationId = await seedConversation(student.id, {
        messages: [{ role: 'assistant', content: '我记住了这些内容。', structuredContent: { kind: 'memory_result', context: EMPTY_CONTEXT, memories } }],
      });
      await page.goto(`/chat?c=${conversationId}`);

      // 第一步：仅展开确认区，记忆仍在。
      await page.getByRole('button', { name: '全部清除' }).click();
      await expect(page.locator('.memory-clear-confirm')).toBeVisible();
      await expect(page.locator('.memory-manager .memory-item')).toHaveCount(3);

      // 第二步：显式确认后才真正清除。
      await page.locator('.memory-clear-confirm').getByRole('button', { name: '确认清除全部记忆' }).click();
      await expect(page.locator('.memory-empty')).toContainText('学习记忆已清空');
      const { count } = await adminClient().from('learning_memories').select('id', { count: 'exact', head: true }).eq('user_id', student.id);
      expect(count).toBe(0);

      // 档案（作文/报告）不受影响。
      await page.goto(`/reports/${fixture.reportId}`);
      await expect(page.getByRole('heading', { name: '24 / 30' })).toBeVisible();
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('记忆服务降级时给出可读警告，不阻塞对话', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      await page.route('**/api/chat', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c1', assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c2',
          replayed: false,
          warning: { code: 'memory_unavailable', operation: 'list_memories', message: '学习记忆暂不可用，本次答复未使用长期记忆' },
          message: '我已收到你的问题。',
          decision: { kind: 'reply', message: '我已收到你的问题。', context: EMPTY_CONTEXT },
        }),
      }));
      await page.goto('/chat');
      await page.getByLabel('输入消息').fill('你会什么？');
      await page.getByRole('button', { name: '发送' }).click();
      await expect(page.locator('.workspace-notice')).toContainText('学习记忆暂不可用，本次答复未使用长期记忆');
      await expect(page.getByText('我已收到你的问题。')).toBeVisible();
    } finally {
      await deleteStudent(student.id);
    }
  });
});
