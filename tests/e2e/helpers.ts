import { createClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';
import type { GradingReport } from '@/lib/grading/schema';
import { ESSAY_GROUP_FIXTURES, type SeededEssayGroup } from './fixtures/essay-group';

export function adminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export async function createStudent() {
  const email = `e2e-student-${crypto.randomUUID()}@example.test`;
  const password = `E2E!${crypto.randomUUID()}a9`;
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  return { id: data.user.id, email, password };
}

export async function login(page: Page, email: string, password: string, next?: string) {
  // 每个测试身份使用独立的文档保留网段来源，避免共享本地代理的认证限流桶。
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200) + 1}` });
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel('邮箱').fill(email);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
}

export async function deleteStudent(id: string) {
  await adminClient().auth.admin.deleteUser(id);
}

// 付费报告：e2e 种子权益。真实跑批改流程的用例需要可用次数；seedReport 默认绑定已核销报告。
export async function grantReportCredits(userId: string, totalCredits = 8) {
  const { error } = await adminClient().rpc('grant_report_credits', {
    p_user_id: userId,
    p_order_id: `e2e-order-${crypto.randomUUID()}`,
    p_kind: totalCredits === 1 ? 'single_report' : 'bundle_8_reports_90d',
    p_total_credits: totalCredits,
    p_expires_at: null,
  });
  if (error) throw error;
}

// 把一份已存在的报告绑定为「已核销」：报告卡与报告页经服务端权益校验后才可读。
export async function bindReportCredit(userId: string, reportId: string) {
  const admin = adminClient();
  const { data, error } = await admin.rpc('reserve_report_credit', {
    p_user_id: userId, p_order_id: null, p_request_id: `e2e-seed:${reportId}`,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { reservation_id: string; attempt_token: string };
  const { error: commitError } = await admin.rpc('commit_report_credit', {
    p_reservation_id: row.reservation_id, p_attempt_token: row.attempt_token, p_report_id: reportId,
  });
  if (commitError) throw commitError;
}

interface SeedMessage {
  role: 'user' | 'assistant';
  content: string;
  citations?: unknown[];
  paragraphFeedback?: unknown;
  structuredContent?: unknown;
}

export async function seedConversation(
  userId: string,
  options: { title?: string; context?: unknown; updatedAt?: string; messages?: SeedMessage[] },
): Promise<string> {
  const admin = adminClient();
  const { data: conversation, error } = await admin.from('conversations').insert({
    user_id: userId,
    title: options.title ?? '历史对话',
    context: options.context ?? {},
    updated_at: options.updatedAt ?? new Date().toISOString(),
  }).select().single();
  if (error) throw error;
  let index = 0;
  for (const message of options.messages ?? []) {
    const { error: messageError } = await admin.from('messages').insert({
      conversation_id: conversation.id as string,
      user_id: userId,
      role: message.role,
      content: message.content,
      kind: message.role === 'user' ? 'question' : 'answer',
      citations: message.citations ?? [],
      paragraph_feedback: message.paragraphFeedback ?? null,
      structured_content: message.structuredContent ?? null,
      created_at: new Date(Date.now() + index * 1000).toISOString(),
    });
    if (messageError) throw messageError;
    index += 1;
  }
  return conversation.id as string;
}

// 可复核作文组（tests/e2e/fixtures/essay-group.ts）：重复问题/例外/进步三篇 fixtures。
// 时间错开落在最近 30 天默认分析窗口内；返回 id 映射供断言与清理。
export async function seedEssayGroup(userId: string): Promise<SeededEssayGroup> {
  const admin = adminClient();
  const essayIds = {} as Record<string, string>;
  const revisionIds = {} as Record<string, string[]>;
  let day = 1;
  for (const fixture of ESSAY_GROUP_FIXTURES) {
    const { data: essay, error } = await admin.from('essays').insert({
      user_id: userId,
      course: fixture.course,
      level: fixture.level,
      assessment_type: fixture.assessmentType,
      title: fixture.title,
    }).select().single();
    if (error) throw error;
    const ids: string[] = [];
    for (const revision of fixture.revisions) {
      const { data, error: revisionError } = await admin.from('essay_revisions').insert({
        essay_id: essay.id,
        user_id: userId,
        revision_number: revision.revisionNumber,
        input: revision.input,
        origin: 'submitted',
        created_at: new Date(Date.now() - day * 86_400_000).toISOString(),
      }).select().single();
      if (revisionError) throw revisionError;
      ids.push(data.id);
      day += 1;
    }
    essayIds[fixture.key] = essay.id;
    revisionIds[fixture.key] = ids;
  }
  return { essayIds, revisionIds } as SeededEssayGroup;
}

export function sampleReport(userId: string): GradingReport {
  return {
    userId, assessmentType: 'paper2', level: 'SL', totalScore: 24, maxScore: 30,
    responses: [{
      responseIndex: 0, score: 24, maxScore: 30,
      criteria: [
        { criterion: 'A', score: 8, maxScore: 10, reason: '对两部作品的理解扎实，但部分比较结论仍可更紧扣论题。', strengths: ['作品细节选择恰当'], citations: [{ chunkId: 'rubric-2021-paper2-A', sourceId: 'official-langlit-2021', title: '官方评分标准 · 试卷二·标准 A', pageStart: 58, pageEnd: 59, excerpt: '对论题的应答表明对作品有良好的了解和理解，并对它们的意义做了扎实的诠释。', kind: 'official_rubric' }], essayEvidence: { paragraph: 2, excerpt: '两部作品的叙述者都选择沉默' } },
        { criterion: 'B', score: 7, maxScore: 10, reason: '能够分析作者选择，但评价尚未始终解释意义如何被建构。', strengths: ['比较好坏分明'], citations: [{ chunkId: 'rubric-2021-paper2-B', sourceId: 'official-langlit-2021', title: '官方评分标准 · 试卷二·标准 B', pageStart: 59, pageEnd: 60, excerpt: '对所选作品中作者的选择做了较好的比较和对照。', kind: 'official_rubric' }], essayEvidence: { paragraph: 3, excerpt: '第一人称限制使读者更接近人物' } },
        { criterion: 'C', score: 4, maxScore: 5, reason: '结构平衡且重点明确，段间衔接还可更自然。', strengths: ['比较结构清楚'], citations: [], essayEvidence: { paragraph: 1, excerpt: '本文从叙述视角与意象两方面比较' } },
        { criterion: 'D', score: 5, maxScore: 5, reason: '语言准确，语体适合正式比较论文。', strengths: ['术语使用稳定'], citations: [], essayEvidence: { paragraph: 4, excerpt: '这一选择强化了人物的无力感' } },
      ],
    }],
    suggestions: [{ responseIndex: 0, paragraph: 3, problem: '手法分析先于意义评价', action: '删去重复的“使用了第一人称”，补写这种视角如何让读者误解人物，再与另一部作品对照。' }],
    nextTime: '每个主体段都以论题句收尾，检查比较是否真正回应了题目。',
  };
}

export async function seedReport(userId: string) {
  const admin = adminClient();
  // 付费报告：种子用户默认持有套餐次数，两份种子报告均绑定为已核销。
  await grantReportCredits(userId, 8);
  const { data: essay, error: essayError } = await admin.from('essays').insert({ user_id: userId, course: 'language_literature', level: 'SL', assessment_type: 'paper2', title: '《作品甲》与《作品乙》：孤独的呈现' }).select().single();
  if (essayError) throw essayError;
  const revisionIds: string[] = [];
  for (const revisionNumber of [1, 2]) {
    const { data, error } = await admin.from('essay_revisions').insert({ essay_id: essay.id, user_id: userId, revision_number: revisionNumber, input: { course: 'language_literature', level: 'SL', assessmentType: 'paper2', question: '比较孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20) } }).select().single();
    if (error) throw error;
    revisionIds.push(data.id);
  }
  const report = sampleReport(userId);
  const first = { ...report, totalScore: 21, responses: [{ ...report.responses[0], score: 21 }] };
  const { data: oldReport, error: oldError } = await admin.from('reports').insert({ revision_id: revisionIds[0], user_id: userId, status: 'complete', total_score: 21, max_score: 30, guide_version: 'language-literature-2021', report: first, created_at: new Date(Date.now() - 86_400_000).toISOString() }).select().single();
  if (oldError) throw oldError;
  const { data: current, error } = await admin.from('reports').insert({ revision_id: revisionIds[1], user_id: userId, status: 'complete', total_score: 24, max_score: 30, guide_version: 'language-literature-2021', report, model: 'fixture' }).select().single();
  if (error) throw error;
  await bindReportCredit(userId, oldReport.id as string);
  await bindReportCredit(userId, current.id as string);
  return { essayId: essay.id as string, revisionId: revisionIds[1], reportId: current.id as string, oldReportId: oldReport.id as string };
}
