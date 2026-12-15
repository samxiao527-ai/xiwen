import { expect, test } from '@playwright/test';
import { createStudent, deleteStudent, login } from './helpers';

const EMPTY_CONTEXT = { currentObject: null, pendingConfirmation: null, pendingScope: null };

function readingListItem(overrides: Record<string, unknown>) {
  return {
    essayId: crypto.randomUUID(),
    revisionId: crypto.randomUUID(),
    revisionNumber: 2,
    title: '孤独的呈现',
    assessmentType: 'paper2',
    level: 'SL',
    origin: 'submitted',
    savedAt: '2026-11-10T08:00:00.000Z',
    ...overrides,
  };
}

function analysisResultFixture(overrides: Record<string, unknown> = {}) {
  const readingList = [
    readingListItem({ title: '孤独的呈现', revisionNumber: 2, savedAt: '2026-11-10T08:00:00.000Z' }),
    readingListItem({ title: '沉默的证人', revisionNumber: 1, assessmentType: 'paper1', level: 'HL', savedAt: '2026-11-05T08:00:00.000Z' }),
    readingListItem({ title: '广告语言分析', revisionNumber: 3, origin: 'saved_draft', savedAt: '2026-11-01T08:00:00.000Z' }),
    readingListItem({ title: '故乡的月光', revisionNumber: 1, savedAt: '2026-10-28T08:00:00.000Z' }),
    readingListItem({ title: '成长的代价', revisionNumber: 2, savedAt: '2026-10-20T08:00:00.000Z' }),
  ];
  return {
    kind: 'cross_essay_analysis',
    asOf: '2026-11-17T08:00:00.000Z',
    fromDate: '2026-10-18',
    toDate: '2026-11-17',
    readingList,
    coverage: [
      { dimension: 'argumentation', essayCount: 5, totalEssays: 5 },
      { dimension: 'structure', essayCount: 5, totalEssays: 5 },
      { dimension: 'textual_evidence', essayCount: 3, totalEssays: 5 },
      { dimension: 'analysis', essayCount: 5, totalEssays: 5 },
      { dimension: 'language', essayCount: 5, totalEssays: 5 },
    ],
    commonIssues: [
      {
        dimension: 'analysis',
        problemKey: 'technique_listing',
        observation: '主体段先罗列手法，意义评价滞后于作者选择分析。',
        explanation: '分析段以“使用了……”开篇会削弱评价与论题的联系。',
        nextAction: '每个主体段先用一句话评价意义，再回引手法作为证据。',
        coveredEssayIds: ['a', 'b', 'c', 'd'],
        coverage: { count: 2, total: 6 },
        evidence: [
          { essayId: 'a', revisionId: 'ra', title: '孤独的呈现', paragraph: 2, excerpt: '作者使用了第一人称限制视角让读者误解人物' },
          { essayId: 'b', revisionId: 'rb', title: '沉默的证人', paragraph: 3, excerpt: '通过意象并置制造张力' },
        ],
        exceptions: [{ essayId: 'e', title: '成长的代价' }],
      },
    ],
    improved: [
      { dimension: 'structure', essayId: 'e', revisionId: 're', title: '成长的代价', observation: '段间衔接已明显改善', trend: 'improved', evidence: [{ paragraph: 1, excerpt: '其次，叙述视角的切换让对比更锋利' }] },
    ],
    persistent: [
      { dimension: 'textual_evidence', essayId: 'a', revisionId: 'ra', title: '孤独的呈现', observation: '引用后仍缺少对引文功能的解释', trend: 'persistent', evidence: [{ paragraph: 4, excerpt: '“沉默的证人”' }] },
    ],
    emerging: [
      { dimension: 'language', essayId: 'c', revisionId: 'rc', title: '广告语言分析', observation: '新近出现口语化表达混入正式语体', trend: 'new', evidence: [{ paragraph: 2, excerpt: '这个手法真的很有效果' }] },
    ],
    incomplete: [],
    complete: true,
    ...overrides,
  };
}

function chatJson(message: string, decision: Record<string, unknown>) {
  return {
    conversationId: '11111111-2222-3333-4444-555555555555',
    userMessageId: 'aaaaaaaa-0000-0000-0000-000000000001',
    assistantMessageId: 'aaaaaaaa-0000-0000-0000-000000000002',
    replayed: false,
    warning: null,
    message,
    decision: { context: EMPTY_CONTEXT, ...decision },
  };
}

test.describe('跨作文分析', () => {
  test('范围清单确认：数量、标题、类型、日期、稿件来源与确认动作', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const received: string[] = [];
      await page.route('**/api/chat', async (route) => {
        const body = route.request().postDataJSON() as { content: string };
        received.push(body.content);
        if (received.length === 1) {
          return route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify(chatJson('本次分析将逐篇阅读以下 3 篇作文（2026-10-18 至 2026-11-17）：…回复“确认”开始。', {
              kind: 'analysis_scope',
              asOf: '2026-11-17T08:00:00.000Z',
              fromDate: '2026-10-18',
              toDate: '2026-11-17',
              essayCount: 3,
              singleEssay: false,
              readingList: [
                readingListItem({ title: '孤独的呈现', revisionNumber: 2 }),
                readingListItem({ title: '广告语言分析', assessmentType: 'paper1', level: 'HL', revisionNumber: 1, origin: 'saved_draft', savedAt: '2026-11-01T08:00:00.000Z' }),
                readingListItem({ title: '故乡的月光', revisionNumber: 1, savedAt: '2026-10-28T08:00:00.000Z' }),
              ],
            })),
          });
        }
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify(chatJson('分析任务已创建，将逐篇阅读 3 篇作文。', {
            kind: 'task_created',
            task: {
              id: '22222222-3333-4444-5555-666666666666', userId: student.id, kind: 'cross_essay_analysis', status: 'pending', stage: 'pending',
              input: {}, result: {}, idempotencyKey: 'k', completedUnits: 0, totalUnits: 5, attemptCount: 1, leaseExpiresAt: null, error: null,
              createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:00:01.000Z',
            },
          })),
        });
      });
      await page.goto('/chat');

      await page.getByLabel('输入消息').fill('我最近 30 天的作文有什么共同问题？');
      await page.getByRole('button', { name: '发送' }).click();

      const scope = page.locator('.analysis-scope-card');
      await expect(scope).toBeVisible();
      await expect(scope).toContainText('3 篇作文');
      await expect(scope).toContainText('2026-10-18 至 2026-11-17');
      await expect(scope.locator('.scope-list li')).toHaveCount(3);
      await expect(scope.locator('.scope-list')).toContainText('《孤独的呈现》 · Paper 2 SL · 第 2 稿 · 2026-11-10（已提交）');
      await expect(scope.locator('.scope-list')).toContainText('《广告语言分析》 · Paper 1 HL · 第 1 稿 · 2026-11-01（主动保存的草稿）');

      // 确认动作以普通消息发送，由服务端协调器裁决。
      await scope.getByRole('button', { name: '确认开始分析' }).click();
      expect(received[1]).toBe('确认');
      await expect(page.locator('.task-status')).toContainText('跨作文分析');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('完整结果：覆盖数、逐篇证据、例外、趋势与阅读清单都来自服务端结果', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      await page.route('**/api/chat', async (route) => {
        const body = route.request().postDataJSON() as { content: string };
        if (body.content.includes('共同问题')) {
          return route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify(chatJson('本次分析将逐篇阅读以下 5 篇作文：…', {
              kind: 'analysis_scope', asOf: '2026-11-17T08:00:00.000Z', fromDate: '2026-10-18', toDate: '2026-11-17', essayCount: 5, singleEssay: false,
              readingList: analysisResultFixture().readingList,
            })),
          });
        }
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify(chatJson('分析完成。', {
            kind: 'task_created',
            task: {
              id: '22222222-3333-4444-5555-666666666666', userId: student.id, kind: 'cross_essay_analysis', status: 'complete', stage: 'complete',
              input: {}, idempotencyKey: 'k', completedUnits: 7, totalUnits: 7, attemptCount: 1, leaseExpiresAt: null, error: null,
              createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:05:00.000Z',
              result: { analysis: analysisResultFixture() },
            },
          })),
        });
      });
      await page.goto('/chat');

      await page.getByLabel('输入消息').fill('我最近 30 天的作文有什么共同问题？');
      await page.getByRole('button', { name: '发送' }).click();
      await page.locator('.analysis-scope-card').getByRole('button', { name: '确认开始分析' }).click();

      const result = page.locator('.analysis-result');
      await expect(result).toBeVisible();
      // 摘要：篇数与起止日期。
      await expect(result.locator('.analysis-summary')).toHaveText('本次逐篇阅读了你在 2026-10-18 至 2026-11-17 保存的 5 篇作文，以下结论来自作文原文；旧报告仅用于核对之前的反馈。');
      // 覆盖数直接使用服务端计算值（2/6，与清单 5 篇不一致恰恰证明不是前端重算）。
      const issue = result.locator('.issue', { hasText: '主体段先罗列手法' });
      await expect(issue.locator('.issue-coverage')).toHaveText('6 篇中 2 篇出现');
      // 逐篇证据：标题与段落定位。
      await expect(issue.locator('.issue-evidence')).toContainText('《孤独的呈现》第 2 段');
      await expect(issue.locator('.issue-evidence')).toContainText('“作者使用了第一人称限制视角让读者误解人物”');
      await expect(issue.locator('.issue-evidence')).toContainText('《沉默的证人》第 3 段');
      // 解释、下一步、例外。
      await expect(issue).toContainText('每个主体段先用一句话评价意义，再回引手法作为证据。');
      await expect(issue.locator('.issue-exceptions')).toContainText('《成长的代价》');
      // 趋势：改善 / 持续 / 新出现。
      await expect(result.locator('.trend-improved')).toContainText('段间衔接已明显改善');
      await expect(result.locator('.trend-persistent')).toContainText('引用后仍缺少对引文功能的解释');
      await expect(result.locator('.trend-emerging')).toContainText('新近出现口语化表达混入正式语体');
      // 阅读清单与维度覆盖（原生 details/summary，summary 以 CSS 定位：Chromium AX 将 summary 映射为 generic）。
      await result.locator('details.analysis-reading > summary').click();
      await expect(result.locator('.analysis-reading-list li')).toHaveCount(5);
      await expect(result.locator('.analysis-reading-list')).toContainText('《广告语言分析》 · Paper 2 SL · 第 3 稿 · 2026-11-01（主动保存的草稿）');
      await expect(result.locator('.analysis-coverage')).toContainText('文本证据 3/5 篇');
      // 完整标记。
      await expect(result.locator('.analysis-complete')).toContainText('全部分析完成');
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('部分失败的结果明确标记为不完整，不写成完整结论', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const incomplete = analysisResultFixture({ complete: false, incomplete: ['《广告语言分析》的稿件在范围确认后被删除，未能读取。'] });
      await page.route('**/api/chat', async (route) => {
        const body = route.request().postDataJSON() as { content: string };
        if (body.content.includes('共同问题')) {
          return route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify(chatJson('本次分析将逐篇阅读以下 5 篇作文：…', {
              kind: 'analysis_scope', asOf: '2026-11-17T08:00:00.000Z', fromDate: '2026-10-18', toDate: '2026-11-17', essayCount: 5, singleEssay: false,
              readingList: incomplete.readingList,
            })),
          });
        }
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify(chatJson('分析结束，但部分作文读取失败。', {
            kind: 'task_created',
            task: {
              id: '22222222-3333-4444-5555-666666666666', userId: student.id, kind: 'cross_essay_analysis', status: 'complete', stage: 'complete',
              input: {}, idempotencyKey: 'k', completedUnits: 7, totalUnits: 7, attemptCount: 1, leaseExpiresAt: null, error: null,
              createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:05:00.000Z',
              result: { analysis: incomplete },
            },
          })),
        });
      });
      await page.goto('/chat');
      await page.getByLabel('输入消息').fill('我最近 30 天的作文有什么共同问题？');
      await page.getByRole('button', { name: '发送' }).click();
      await page.locator('.analysis-scope-card').getByRole('button', { name: '确认开始分析' }).click();

      const result = page.locator('.analysis-result');
      await expect(result).toBeVisible();
      await expect(result.locator('.analysis-incomplete')).toContainText('本次分析不完整');
      await expect(result.locator('.analysis-incomplete')).toContainText('《广告语言分析》的稿件在范围确认后被删除，未能读取。');
      await expect(result.locator('.analysis-complete')).toHaveCount(0);
    } finally {
      await deleteStudent(student.id);
    }
  });

  test('只有一篇作文时只给单篇观察，不输出共同问题', async ({ page }) => {
    const student = await createStudent();
    try {
      await login(page, student.email, student.password);
      const single = analysisResultFixture({
        readingList: [readingListItem({ title: '孤独的呈现' })],
        commonIssues: [],
        coverage: [],
        improved: [], persistent: [], emerging: [],
      });
      await page.route('**/api/chat', async (route) => {
        const body = route.request().postDataJSON() as { content: string };
        if (body.content.includes('最近')) {
          return route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify(chatJson('本次分析将逐篇阅读以下 1 篇作文：…', {
              kind: 'analysis_scope', asOf: '2026-11-17T08:00:00.000Z', fromDate: '2026-10-18', toDate: '2026-11-17', essayCount: 1, singleEssay: true,
              readingList: single.readingList,
            })),
          });
        }
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify(chatJson('分析完成。', {
            kind: 'task_created',
            task: {
              id: '22222222-3333-4444-5555-666666666666', userId: student.id, kind: 'cross_essay_analysis', status: 'complete', stage: 'complete',
              input: {}, idempotencyKey: 'k', completedUnits: 3, totalUnits: 3, attemptCount: 1, leaseExpiresAt: null, error: null,
              createdAt: '2026-11-17T08:00:00.000Z', updatedAt: '2026-11-17T08:02:00.000Z',
              result: { analysis: single },
            },
          })),
        });
      });
      await page.goto('/chat');
      await page.getByLabel('输入消息').fill('看看我最近的问题');
      await page.getByRole('button', { name: '发送' }).click();

      await expect(page.locator('.analysis-scope-card .scope-single')).toContainText('只有一篇作文，只能给出单篇观察，不能称为共同问题。');
      await page.locator('.analysis-scope-card').getByRole('button', { name: '确认开始分析' }).click();
      const result = page.locator('.analysis-result');
      await expect(result).toBeVisible();
      await expect(result.getByRole('heading', { name: '共同问题' })).toHaveCount(0);
    } finally {
      await deleteStudent(student.id);
    }
  });
});
