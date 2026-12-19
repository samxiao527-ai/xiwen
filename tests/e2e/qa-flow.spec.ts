import { expect, test } from '@playwright/test';
import rubricData from '../../knowledge/official/language-literature-2021-rubrics.json' with { type: 'json' };
import type { RubricDefinition } from '@/lib/knowledge/types';
import { adminClient, createStudent, deleteStudent, login } from './helpers';

const paper1A = (rubricData.rubrics as RubricDefinition[]).find((rubric) =>
  rubric.assessmentType === 'paper1' && rubric.criterion === 'A',
);
if (!paper1A) throw new Error('缺少 Paper 1 标准 A 测试资料');

test('免费带出处答疑与未覆盖常识回答', async ({ page }) => {
  const student = await createStudent();
  const sourceId = `e2e-qa-source-${student.id}`;
  const admin = adminClient();
  try {
    const { error: sourceError } = await admin.from('sources').insert({
      id: sourceId, title: 'E2E 内部试点评分标准', kind: 'official', course: 'language_literature',
      guide_version: 'language-literature-2021', status: 'active', rights_status: 'internal_pilot',
      checksum: `e2e-${student.id}`,
    });
    expect(sourceError).toBeNull();
    const { error: chunksError } = await admin.from('knowledge_chunks').insert({
      id: `e2e-qa-rubric-${student.id}-A`,
      source_id: sourceId,
      ordinal: 1,
      text: [paper1A.title, ...paper1A.questions, ...paper1A.descriptors.map((item) => `${item.minScore}–${item.maxScore} 分：${item.text}`)].join('\n'),
      page_start: Math.min(...paper1A.descriptors.map((item) => item.pageStart)),
      page_end: Math.max(...paper1A.descriptors.map((item) => item.pageEnd)),
      chapter: '试卷一·标准 A',
      tags: ['官方评分标准', '锁定'],
      kind: 'official_rubric',
      assessment_type: 'paper1',
      criterion: 'A',
      guide_version: paper1A.guideVersion,
      active: true,
    });
    expect(chunksError).toBeNull();
    await login(page, student.email, student.password);
    const request = page.context().request;

    const uncovered = await request.post('/api/chat', {
      headers: { 'content-type': 'application/json' },
      data: JSON.stringify({ content: '量子纠缠是什么？', clientRequestId: `qa-uncovered-${student.id}` }),
    });
    if (!uncovered.ok()) {
      const text = await uncovered.text();
      throw new Error(`未覆盖问题 API 返回 ${uncovered.status()}: ${text}`);
    }
    const uncoveredBody = await uncovered.json() as {
      message?: string;
      decision?: { structured?: { qa?: { kind?: string; claims?: Array<{ text?: string; citations?: unknown[] }> } } } };
    expect(uncoveredBody.decision?.structured?.qa?.kind).toBe('answer');
    expect(uncoveredBody.decision?.structured?.qa?.claims?.length).toBeGreaterThan(0);

    const cited = await request.post('/api/chat', {
      headers: { 'content-type': 'application/json' },
      data: JSON.stringify({ content: '2021 年 IB 中文 A 语言与文学 Paper 1 SL 官方评分标准中，标准 A 的满分是多少？请核查资料。', clientRequestId: `qa-cited-${student.id}` }),
    });
    if (!cited.ok()) {
      const text = await cited.text();
      throw new Error(`有资料问题 API 返回 ${cited.status()}: ${text}`);
    }
    const citedBody = await cited.json() as {
      decision?: { structured?: { qa?: { kind?: string; claims?: Array<{ text?: string; citations?: unknown[] }> } } } };
    expect(citedBody.decision?.structured?.qa?.kind).toBe('answer');
    expect(citedBody.decision?.structured?.qa?.claims?.[0].citations?.length).toBeGreaterThan(0);

  } finally {
    await admin.from('sources').delete().eq('id', sourceId);
    await deleteStudent(student.id);
  }
});


test('考纲事实问题展示思考摘要与确定性答案，出处按需展开', async ({ page }) => {
  const student = await createStudent();
  try {
    await login(page, student.email, student.password);
    const message = 'Paper 2 Criterion C 是“重点和组织”，满分 5 分。Paper 2 共四项标准，总分 30 分。';
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as { content?: string };
      expect(body.content).toBe('Paper 2 Criterion C 满分是多少？');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555',
          userMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c1',
          assistantMessageId: 'aaaaaaaa-0000-0000-0000-0000000000c2',
          replayed: false,
          warning: null,
          message,
          decision: {
            kind: 'reply', message,
            context: { currentObject: null, pendingConfirmation: null, pendingScope: null },
            structured: {
              qa: {
                kind: 'answer',
                thinking: ['先核对 Criterion C 的名称与满分，再区分单项标准和总分。'],
                claims: [{
                  text: message,
                  citations: [{
                    chunkId: 'rubric-2021-paper2-C', sourceId: 'official-langlit-2021',
                    title: '官方评分标准 · 试卷二·标准 C', pageStart: 60, pageEnd: 61,
                    excerpt: '重点和组织：对思想观点的表达在何种程度上是有条理、平衡和有重点的？',
                    kind: 'official_rubric',
                  }],
                }],
              },
            },
          },
        }),
      });
    });

    await page.goto('/chat');
    await page.getByLabel('输入消息').fill('Paper 2 Criterion C 满分是多少？');
    await page.getByRole('button', { name: '发送' }).click();
    await expect(page.locator('.message-assistant')).toContainText('重点和组织');
    await expect(page.locator('.message-assistant')).toContainText('满分 5 分');
    await expect(page.locator('.assistant-thinking-summary')).toContainText('先核对 Criterion C');
    await expect(page.locator('.reference-chip')).toHaveCount(0);
    await expect(page.locator('.reference-section')).toHaveCount(0);
    await expect(page.locator('.citation-dialog')).toBeHidden();
    await expect(page.locator('.message-assistant')).not.toContainText('官方评分标准');
    await expect(page.locator('.message-assistant')).not.toContainText('第 60–61 页');
    const trigger = page.getByRole('button', { name: '出处 1：《官方评分标准 · 试卷二·标准 C》第 60–61 页' });
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText('出处 1');
    await trigger.click();
    await expect(page.getByRole('dialog', { name: '官方评分标准 · 试卷二·标准 C' })).toBeVisible();
    await expect(page.locator('.citation-dialog')).toContainText('重点和组织');
    await page.getByRole('button', { name: '关闭出处' }).click();
    await expect(trigger).toBeFocused();
  } finally {
    await deleteStudent(student.id);
  }
});


test('免费升级边界、5 次配额与次日恢复', async ({ page }) => {
  const student = await createStudent();
  let accepted = 0;
  let nextDay = false;
  try {
    await login(page, student.email, student.password);
    await page.route('**/api/chat', async (route) => {
      const body = route.request().postDataJSON() as { content?: string };
      if (body.content?.includes('Criterion A')) {
        return route.fulfill({
          status: 402, contentType: 'application/json',
          body: JSON.stringify({ code: 'requires_report', error: '这项需求属于单篇详细报告。', sampleReportUrl: '/sample-report' }),
        });
      }
      if (accepted >= 5 && !nextDay) {
        return route.fulfill({
          status: 429, headers: { 'Retry-After': '86400' }, contentType: 'application/json',
          body: JSON.stringify({ code: 'quota_exceeded', error: '今天的 5 次免费答疑已用完，明天再来。' }),
        });
      }
      accepted += 1;
      const message = `第 ${accepted} 次：先说明作者选择，再联系意义建构。`;
      return route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({
          conversationId: '11111111-2222-3333-4444-555555555555', userMessageId: crypto.randomUUID(),
          assistantMessageId: crypto.randomUUID(), replayed: false, warning: null, message,
          decision: {
            kind: 'reply', message, context: { currentObject: null, pendingConfirmation: null, pendingScope: null },
            structured: { qa: { kind: 'answer', claims: [{ text: message, citations: [{ chunkId: 'k1', sourceId: 's1', title: '官方指南', pageStart: 1, pageEnd: 1, excerpt: '作者选择', kind: 'official_guide' }] }] } },
          },
        }),
      });
    });
    await page.goto('/chat');
    const ask = (content: string) => page.evaluate(async (value) => {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: value, clientRequestId: crypto.randomUUID() }),
      });
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    }, content);

    const first = await ask('作者意图怎么写？');
    expect(first.status).toBe(200);
    expect(JSON.stringify(first.body)).toContain('citations');
    expect(JSON.stringify(first.body)).not.toContain('paragraphFeedback');
    const upgrade = await ask('请按 Criterion A、B、C、D 给整篇评分。');
    expect(upgrade.status).toBe(402);
    expect(upgrade.body.sampleReportUrl).toBe('/sample-report');
    for (let index = 0; index < 4; index += 1) expect((await ask(`问题 ${index}`)).status).toBe(200);
    expect((await ask('第六次问题')).status).toBe(429);
    nextDay = true;
    expect((await ask('次日问题')).status).toBe(200);
  } finally {
    await deleteStudent(student.id);
  }
});
