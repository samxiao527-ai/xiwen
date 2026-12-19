import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { PortfolioBrowser } from '@/components/portfolio-browser';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { loadLearnerPortfolio } from '@/lib/portfolio/service';
import { searchPortfolioItems } from '@/lib/portfolio/search';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const MARKERS = {
  draftTitle: 'PORTFOLIO_DRAFT_TITLE_7Q',
  draftQuestion: 'PORTFOLIO_PAPER2_QUESTION_8R',
  draftWorks: 'PORTFOLIO_PAPER2_WORKS_9S',
  draftContent: 'PORTFOLIO_DRAFT_CONTENT_1T',
  mergedTitle: 'PORTFOLIO_MERGED_TITLE_2U',
  source: 'PORTFOLIO_PAPER1_SOURCE_3V',
  guiding: 'PORTFOLIO_PAPER1_GUIDING_4W',
  essay: 'PORTFOLIO_STUDENT_ESSAY_5X',
  oldReason: 'PORTFOLIO_OLD_CRITERION_REASON_6Y',
  newStrength: 'PORTFOLIO_NEW_STRENGTH_7Z',
  suggestion: 'PORTFOLIO_SUGGESTION_8A',
  nextTime: 'PORTFOLIO_NEXT_TIME_9B',
  oldQuestion: 'PORTFOLIO_OLD_REFLECTION_QUESTION_1C',
  oldAnswer: 'PORTFOLIO_OLD_REFLECTION_ANSWER_2D',
  newQuestion: 'PORTFOLIO_NEW_REFLECTION_QUESTION_3E',
  newAnswer: 'PORTFOLIO_NEW_REFLECTION_ANSWER_4F',
  reportOnlyTitle: 'PORTFOLIO_REPORT_ONLY_TITLE_5G',
  reportOnlyReflection: 'PORTFOLIO_REPORT_ONLY_REFLECTION_6H',
  locked: 'PORTFOLIO_LOCKED_SECRET_7I',
  released: 'PORTFOLIO_RELEASED_SECRET_8J',
  pending: 'PORTFOLIO_PENDING_SECRET_9K',
  failed: 'PORTFOLIO_FAILED_SECRET_1L',
  foreign: 'PORTFOLIO_FOREIGN_SECRET_2M',
  malformedInput: 'PORTFOLIO_MALFORMED_INPUT_3N',
  malformedReport: 'PORTFOLIO_MALFORMED_REPORT_4O',
  orphan: 'PORTFOLIO_ORPHAN_ANSWER_5P',
  forged: 'PORTFOLIO_FORGED_ANSWER_6Q',
  crossConversation: 'PORTFOLIO_CROSS_CONVERSATION_7R',
  crossReport: 'PORTFOLIO_CROSS_REPORT_8S',
  crossUser: 'PORTFOLIO_CROSS_USER_9T',
} as const;

function paper1Input(marker: string): GradingInput {
  return {
    course: 'language_literature', level: 'SL', assessmentType: 'paper1',
    responses: [{
      sourceText: `${MARKERS.source} ${marker} 原文长度满足校验要求。`,
      guidingQuestion: `${MARKERS.guiding} 作者选择如何建构意义？`,
      content: `${MARKERS.essay} ${marker} 学生正文具体讨论意象、叙述视角与读者反应。`,
    }],
  };
}

function paper2Input(marker: string): GradingInput {
  return {
    course: 'language_literature', level: 'HL', assessmentType: 'paper2',
    question: `${MARKERS.draftQuestion} ${marker} 如何比较两部作品？`,
    works: [`${MARKERS.draftWorks}作品甲`, `${marker}作品乙`],
    content: `${MARKERS.draftContent} ${marker} 学生比较正文，持续分析作品细节与主题意义。`,
  };
}

function reportFixture(userId: string, input: GradingInput, marker: string, reason = marker): GradingReport {
  const responseIndexes = input.assessmentType === 'paper1' ? input.responses.map((_, index) => index) : [0];
  const mergedFeedback = marker === 'old-report' || marker === 'new-report';
  return {
    userId, assessmentType: input.assessmentType, level: input.level,
    totalScore: 12, maxScore: input.assessmentType === 'paper1' ? 20 : 30,
    responses: responseIndexes.map((responseIndex) => ({
      responseIndex, score: 12, maxScore: input.assessmentType === 'paper1' ? 20 : 30,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion, score: 3, maxScore: input.assessmentType === 'paper2' && ['A', 'B'].includes(criterion) ? 10 : 5,
        reason: criterion === 'A' ? reason : `${marker} 标准 ${criterion} 评语`,
        strengths: criterion === 'A' ? [`${mergedFeedback ? MARKERS.newStrength : '独立优点'} ${marker}`] : [],
        citations: [], essayEvidence: { paragraph: 1, excerpt: marker.slice(0, 40) },
        ...(input.assessmentType === 'paper1' ? { sourceEvidence: { paragraph: 1, excerpt: marker.slice(0, 40) } } : {}),
      })),
    })),
    suggestions: [{
      responseIndex: 0, paragraph: 1,
      problem: `${mergedFeedback ? MARKERS.suggestion : '独立建议'} ${marker}`,
      action: `${marker} 补写形式选择与读者意义之间的推理。`,
      essayEvidence: { paragraph: 1, excerpt: marker.slice(0, 40) },
      ...(input.assessmentType === 'paper1' ? { sourceEvidence: { paragraph: 1, excerpt: marker.slice(0, 40) } } : {}),
    }],
    nextTime: `${mergedFeedback ? MARKERS.nextTime : '独立下一步'} ${marker}`,
  };
}

interface SeedVersionOptions {
  ownerId: string;
  title: string;
  input: unknown;
  origin?: 'saved_draft' | 'submitted';
  revisionNumber?: number;
  createdAt?: string;
  report?: unknown | null;
  status?: 'pending' | 'complete' | 'failed';
  reportCreatedAt?: string;
}

async function seedVersion(options: SeedVersionOptions) {
  const input = options.input as GradingInput;
  const { data: essay, error: essayError } = await admin.from('essays').insert({
    user_id: options.ownerId, course: 'language_literature', level: input.level ?? 'SL',
    assessment_type: input.assessmentType ?? 'paper2', title: options.title,
  }).select('id').single();
  if (essayError) throw essayError;
  const { data: revision, error: revisionError } = await admin.from('essay_revisions').insert({
    essay_id: essay.id, user_id: options.ownerId, revision_number: options.revisionNumber ?? 1,
    input: options.input, origin: options.origin ?? 'submitted', created_at: options.createdAt ?? '2026-12-08T08:00:00.000Z',
  }).select('id').single();
  if (revisionError) throw revisionError;
  if (options.report === undefined) return { essayId: essay.id as string, revisionId: revision.id as string, reportId: null };
  const { data: report, error: reportError } = await admin.from('reports').insert({
    revision_id: revision.id, user_id: options.ownerId, status: options.status ?? 'complete',
    total_score: options.status && options.status !== 'complete' ? null : 12,
    max_score: options.status && options.status !== 'complete' ? null : 20,
    guide_version: 'language-literature-2021', report: options.report,
    created_at: options.reportCreatedAt ?? '2026-12-09T08:00:00.000Z',
  }).select('id').single();
  if (reportError) throw reportError;
  return { essayId: essay.id as string, revisionId: revision.id as string, reportId: report.id as string };
}

async function bindReport(reportId: string, desired: 'reserved' | 'committed' | 'released' = 'committed') {
  const { data, error } = await admin.rpc('reserve_report_credit', {
    p_user_id: userId, p_order_id: null, p_request_id: `portfolio-integration:${reportId}`,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { reservation_id: string; attempt_token: string };
  if (desired !== 'committed') {
    const { error: attachError } = await admin.rpc('attach_report_to_reservation', {
      p_reservation_id: row.reservation_id, p_attempt_token: row.attempt_token, p_report_id: reportId,
    });
    if (attachError) throw attachError;
    if (desired === 'reserved') return;
    const { error: releaseError } = await admin.rpc('release_report_credit', {
      p_reservation_id: row.reservation_id, p_attempt_token: row.attempt_token, p_reason: 'portfolio_test',
    });
    if (releaseError) throw releaseError;
    return;
  }
  const { error: commitError } = await admin.rpc('commit_report_credit', {
    p_reservation_id: row.reservation_id, p_attempt_token: row.attempt_token, p_report_id: reportId,
  });
  if (commitError) throw commitError;
}

async function insertConversation(ownerId: string, title: string) {
  const { data, error } = await admin.from('conversations').insert({ user_id: ownerId, title, context: {} }).select('id').single();
  if (error) throw error;
  return data.id as string;
}

async function insertUserReflection(conversationId: string, ownerId: string, reportId: string, content: string, responseIndex = 0) {
  const { data, error } = await admin.from('messages').insert({
    conversation_id: conversationId, user_id: ownerId, role: 'user', content, kind: 'question',
    structured_content: {
      contextObject: { type: 'report', id: reportId },
      reflection: { responseIndex, anchorId: `evidence:${responseIndex}:A:0` },
    },
  }).select('id').single();
  if (error) throw error;
  return data.id as string;
}

async function insertAssistant(
  conversationId: string,
  ownerId: string,
  content: string,
  reflection: unknown,
  createdAt?: string,
) {
  const { error } = await admin.from('messages').insert({
    conversation_id: conversationId, user_id: ownerId, role: 'assistant', content, kind: 'answer',
    structured_content: { kind: 'reply', reflection },
    ...(createdAt ? { created_at: createdAt } : {}),
  });
  if (error) throw error;
}

async function seedValidTurn(
  conversationId: string,
  reportId: string,
  question: string,
  answer: string,
  createdAt?: string,
) {
  const userMessageId = await insertUserReflection(conversationId, userId, reportId, question);
  await insertAssistant(conversationId, userId, answer, {
    reportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId,
  }, createdAt);
  return userMessageId;
}

let admin: SupabaseClient;
let userId: string;
let otherUserId: string;
let mergedRevisionId: string;
let primaryReportId: string;
let draftRevisionId: string;
let reportOnlyRevisionId: string;

function countingClient(client: SupabaseClient, queries: string[]) {
  return new Proxy(client, {
    get(target, property, receiver) {
      if (property === 'from') {
        return (table: string) => {
          queries.push(table);
          return target.from(table);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

describe('Learner Portfolio 服务端 loader（真实本地 Supabase）', () => {
  beforeAll(async () => {
    if (!url || !serviceKey) throw new Error('Portfolio 集成测试必须连接 .env.test 中的本地 Supabase，禁止 skip');
    admin = createClient(url, serviceKey);
    const first = await admin.auth.admin.createUser({ email: `portfolio-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (first.error) throw first.error;
    userId = first.data.user.id;
    const second = await admin.auth.admin.createUser({ email: `portfolio-other-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (second.error) throw second.error;
    otherUserId = second.data.user.id;
    const { error: grantError } = await admin.rpc('grant_report_credits', {
      p_user_id: userId, p_order_id: `portfolio-order-${crypto.randomUUID()}`,
      p_kind: 'bundle_8_reports_90d', p_total_credits: 100, p_expires_at: null,
    });
    if (grantError) throw grantError;

    const draft = await seedVersion({
      ownerId: userId, title: MARKERS.draftTitle, input: paper2Input('draft'), origin: 'saved_draft',
      createdAt: '2026-12-11T08:00:00.000Z',
    });
    draftRevisionId = draft.revisionId;

    const mergedInput = paper1Input('merged');
    const merged = await seedVersion({
      ownerId: userId, title: MARKERS.mergedTitle, input: mergedInput, origin: 'saved_draft',
      report: reportFixture(userId, mergedInput, 'old-report', MARKERS.oldReason),
      reportCreatedAt: '2026-12-09T08:00:00.000Z',
    });
    mergedRevisionId = merged.revisionId;
    await bindReport(merged.reportId!, 'reserved');
    const { data: latest, error: latestError } = await admin.from('reports').insert({
      revision_id: merged.revisionId, user_id: userId, status: 'complete', total_score: 14, max_score: 20,
      guide_version: 'language-literature-2021',
      report: reportFixture(userId, mergedInput, 'new-report'), created_at: '2026-12-10T08:00:00.000Z',
    }).select('id').single();
    if (latestError) throw latestError;
    primaryReportId = latest.id as string;
    await bindReport(primaryReportId, 'committed');

    const reportOnlyInput = paper2Input('report-only');
    const reportOnly = await seedVersion({
      ownerId: userId, title: MARKERS.reportOnlyTitle, input: reportOnlyInput,
      report: reportFixture(userId, reportOnlyInput, 'report-only'), reportCreatedAt: '2026-12-07T08:00:00.000Z',
    });
    reportOnlyRevisionId = reportOnly.revisionId;
    await bindReport(reportOnly.reportId!);

    const excluded = [
      { title: MARKERS.locked, status: 'complete' as const, access: null },
      { title: MARKERS.released, status: 'complete' as const, access: 'released' as const },
      { title: MARKERS.pending, status: 'pending' as const, access: 'reserved' as const },
      { title: MARKERS.failed, status: 'failed' as const, access: 'reserved' as const },
    ];
    for (const item of excluded) {
      const input = paper2Input(item.title);
      const seeded = await seedVersion({
        ownerId: userId, title: item.title, input, status: item.status,
        report: item.status === 'complete' ? reportFixture(userId, input, item.title) : null,
      });
      if (item.access) await bindReport(seeded.reportId!, item.access);
    }

    const foreignInput = paper2Input(MARKERS.foreign);
    const foreign = await seedVersion({
      ownerId: otherUserId, title: MARKERS.foreign, input: foreignInput, origin: 'saved_draft',
      report: reportFixture(otherUserId, foreignInput, MARKERS.foreign),
    });
    // 即使账本被错误地指向他人报告，reports 查询与嵌套归属校验仍必须排除。
    const { data: grant } = await admin.from('entitlement_grants').select('id,order_id').eq('user_id', userId).single();
    const { error: foreignReservationError } = await admin.from('report_credit_reservations').insert({
      user_id: userId, grant_id: grant!.id, order_id: grant!.order_id,
      request_id: `portfolio-foreign:${foreign.reportId}`, status: 'reserved', report_id: foreign.reportId,
    });
    if (foreignReservationError) throw foreignReservationError;

    await seedVersion({ ownerId: userId, title: MARKERS.malformedInput, input: { content: '旧格式' }, origin: 'saved_draft' });
    const malformedInput = paper2Input('malformed-report');
    const malformed = await seedVersion({
      ownerId: userId, title: MARKERS.malformedReport, input: malformedInput, report: { malformed: true },
    });
    await bindReport(malformed.reportId!);

    const conversationId = await insertConversation(userId, 'Portfolio 合法与伪造解读');
    const validUserMessageId = await seedValidTurn(conversationId, merged.reportId!, MARKERS.oldQuestion, MARKERS.oldAnswer);
    await seedValidTurn(conversationId, primaryReportId, MARKERS.newQuestion, MARKERS.newAnswer);
    await seedValidTurn(conversationId, reportOnly.reportId!, MARKERS.reportOnlyReflection, '另一报告自己的合法回答');

    await insertAssistant(conversationId, userId, MARKERS.orphan, {
      reportId: primaryReportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: crypto.randomUUID(),
    });
    const forgedUserId = await insertUserReflection(conversationId, userId, primaryReportId, '伪造 response 元数据的问题', 0);
    await insertAssistant(conversationId, userId, MARKERS.forged, {
      reportId: primaryReportId, responseIndex: 1, anchorId: 'evidence:0:A:0', userMessageId: forgedUserId,
    });
    const otherConversationId = await insertConversation(userId, '交错会话');
    await insertAssistant(otherConversationId, userId, MARKERS.crossConversation, {
      reportId: primaryReportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: validUserMessageId,
    });
    const crossReportUserId = await insertUserReflection(conversationId, userId, reportOnly.reportId!, '跨报告元数据问题', 0);
    await insertAssistant(conversationId, userId, MARKERS.crossReport, {
      reportId: primaryReportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: crossReportUserId,
    });
    const foreignConversationId = await insertConversation(otherUserId, '他人会话');
    const foreignUserMessageId = await insertUserReflection(foreignConversationId, otherUserId, primaryReportId, '跨用户伪造问题', 0);
    await insertAssistant(conversationId, userId, MARKERS.crossUser, {
      reportId: primaryReportId, responseIndex: 0, anchorId: 'evidence:0:A:0', userMessageId: foreignUserMessageId,
    });
  }, 60_000);

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    if (otherUserId) await admin.auth.admin.deleteUser(otherUserId);
  });

  it('只归并本人 saved_draft 与已解锁 complete 版本，同 revision 去重并稳定选择最新主报告', async () => {
    const queries: string[] = [];
    const items = await loadLearnerPortfolio(countingClient(admin, queries), userId);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.title).sort()).toEqual([
      MARKERS.draftTitle, MARKERS.mergedTitle, MARKERS.reportOnlyTitle,
    ].sort());
    const merged = items.find((item) => item.revisionId === mergedRevisionId)!;
    expect(merged.sources).toEqual(['saved_draft', 'report']);
    expect(merged.reportId).toBe(primaryReportId);
    expect(merged.unlockedReportIds).toHaveLength(2);
    expect(merged.feedbackText).toContain(MARKERS.oldReason);
    expect(merged.feedbackText).toContain(MARKERS.newStrength);
    expect(merged.reflectionTurns.map((turn) => turn.question)).toEqual(expect.arrayContaining([
      MARKERS.oldQuestion, MARKERS.newQuestion,
    ]));
    expect(merged).not.toHaveProperty('report');
    expect(JSON.stringify(merged)).not.toContain('citations');
    // 7 次与报告数无关：草稿清单、草稿输入、权益 ID、报告、会话、assistant、user。
    expect(queries).toEqual([
      'essay_revisions', 'essay_revisions', 'report_credit_reservations', 'reports',
      'conversations', 'messages', 'messages',
    ]);
  });

  it('locked/released/pending/failed/他人及无效记录即使唯一文本命中也不进入项目、索引或计数', async () => {
    const items = await loadLearnerPortfolio(admin, userId);
    const serialized = JSON.stringify(items);
    for (const marker of [
      MARKERS.locked, MARKERS.released, MARKERS.pending, MARKERS.failed, MARKERS.foreign,
      MARKERS.malformedInput, MARKERS.malformedReport,
    ]) {
      expect(serialized).not.toContain(marker);
      expect(searchPortfolioItems(items, marker)).toHaveLength(0);
    }
    expect(items).toHaveLength(3);
  });

  it('反馈、完整解读、Paper 1/2 输入与两种日期格式都真实可检索并返回字段和上下文', async () => {
    const items = await loadLearnerPortfolio(admin, userId);
    const mergedQueries = [
      MARKERS.mergedTitle, MARKERS.source, MARKERS.guiding, MARKERS.essay,
      MARKERS.oldReason, MARKERS.newStrength, MARKERS.suggestion, MARKERS.nextTime,
      MARKERS.oldQuestion, MARKERS.oldAnswer, MARKERS.newQuestion, MARKERS.newAnswer,
      '2026-12-10',
    ];
    for (const query of mergedQueries) {
      const results = searchPortfolioItems(items, query);
      expect(results.map((result) => itemId(result.item)), query).toEqual([mergedRevisionId]);
      expect(results[0].matchedFields.length, query).toBeGreaterThan(0);
      expect(results[0].excerpts.length, query).toBeGreaterThan(0);
    }
    for (const query of [MARKERS.draftQuestion, MARKERS.draftWorks, MARKERS.draftContent]) {
      expect(searchPortfolioItems(items, query).map((result) => itemId(result.item))).toContain(draftRevisionId);
    }
    const merged = items.find((item) => item.revisionId === mergedRevisionId)!;
    expect(searchPortfolioItems(items, merged.displayDate).map((result) => itemId(result.item))).toContain(mergedRevisionId);
    const feedback = searchPortfolioItems(items, MARKERS.oldReason)[0];
    expect(feedback.matchedFields.join(' ')).toContain('反馈');
    expect(feedback.excerpts[0].text).toContain(MARKERS.oldReason);
    expect(searchPortfolioItems(items, MARKERS.reportOnlyReflection).map((result) => itemId(result.item))).toEqual([reportOnlyRevisionId]);
    expect(searchPortfolioItems(items, '')).toHaveLength(3);
    expect(searchPortfolioItems(items, '绝不存在的检索词')).toHaveLength(0);
  });

  it('伪造 user metadata、孤儿、交错会话、跨报告与跨用户配对全部排除', async () => {
    const items = await loadLearnerPortfolio(admin, userId);
    const serialized = JSON.stringify(items);
    for (const marker of [
      MARKERS.orphan, MARKERS.forged, MARKERS.crossConversation, MARKERS.crossReport, MARKERS.crossUser,
    ]) {
      expect(serialized).not.toContain(marker);
      expect(searchPortfolioItems(items, marker)).toHaveLength(0);
    }
  });

  it('50 条较新的 reserved pending 不会挤掉较旧的有效 complete 报告', async () => {
    for (let index = 0; index < 50; index += 1) {
      const input = paper2Input(`overflow-pending-${index}`);
      const pending = await seedVersion({
        ownerId: userId,
        title: `PORTFOLIO_OVERFLOW_PENDING_${index}`,
        input,
        status: 'pending',
        report: null,
      });
      await bindReport(pending.reportId!, 'reserved');
    }

    const items = await loadLearnerPortfolio(admin, userId);
    expect(items.map((item) => item.title).sort()).toEqual([
      MARKERS.draftTitle, MARKERS.mergedTitle, MARKERS.reportOnlyTitle,
    ].sort());
    expect(JSON.stringify(items)).not.toContain('PORTFOLIO_OVERFLOW_PENDING_');
  }, 120_000);

  it('上海时区跨日的卡片、搜索索引与解读日期都使用 2026-12-10', async () => {
    const boundary = '2026-12-09T16:30:00+00:00';
    const input = paper1Input('shanghai-date');
    const seeded = await seedVersion({
      ownerId: userId,
      title: 'PORTFOLIO_SHANGHAI_DATE_TITLE',
      input,
      report: reportFixture(userId, input, 'shanghai-date'),
      reportCreatedAt: boundary,
    });
    await bindReport(seeded.reportId!);
    const conversationId = await insertConversation(userId, 'Portfolio 上海时区日期');
    await seedValidTurn(conversationId, seeded.reportId!, '跨日解读问题', '跨日解读回答', boundary);

    const items = await loadLearnerPortfolio(admin, userId);
    const item = items.find((candidate) => candidate.revisionId === seeded.revisionId)!;
    const html = renderToStaticMarkup(createElement(PortfolioBrowser, { items: [item] }));
    const timeLabels = [...html.matchAll(/<time[^>]*>([^<]+)<\/time>/g)].map((match) => match[1]);
    const matches = (query: string) => searchPortfolioItems(items, query)
      .some((result) => result.item.revisionId === seeded.revisionId);

    expect({
      displayDate: item.displayDate,
      timeLabels,
      matchesShanghaiDate: matches('2026-12-10'),
      matchesDisplayedDate: matches(item.displayDate),
      matchesUtcDate: matches('2026-12-09'),
    }).toEqual({
      displayDate: '2026/12/10',
      timeLabels: ['2026/12/10', '2026/12/10'],
      matchesShanghaiDate: true,
      matchesDisplayedDate: true,
      matchesUtcDate: false,
    });
  });

  it('50 条内部残缺的 newer complete 不占有效名额，较旧完整报告仍返回', async () => {
    const { error: grantError } = await admin.rpc('grant_report_credits', {
      p_user_id: userId,
      p_order_id: `portfolio-inner-malformed-order-${crypto.randomUUID()}`,
      p_kind: 'bundle_8_reports_90d',
      p_total_credits: 100,
      p_expires_at: null,
    });
    expect(grantError).toBeNull();
    for (let index = 0; index < 50; index += 1) {
      const input = paper2Input(`inner-malformed-${index}`);
      const malformed = await seedVersion({
        ownerId: userId,
        title: `PORTFOLIO_INNER_MALFORMED_${index}`,
        input,
        status: 'complete',
        report: {
          userId,
          assessmentType: 'paper2',
          level: 'HL',
          totalScore: 0,
          maxScore: 30,
          responses: [{ responseIndex: 0, score: 0, maxScore: 30, criteria: [] }],
          suggestions: [{ responseIndex: 0, paragraph: 1, problem: '', action: '' }],
          nextTime: '',
        },
      });
      await bindReport(malformed.reportId!, 'reserved');
    }

    const items = await loadLearnerPortfolio(admin, userId);
    expect(items.map((item) => item.title)).toEqual(expect.arrayContaining([
      MARKERS.draftTitle, MARKERS.mergedTitle, MARKERS.reportOnlyTitle,
    ]));
    expect(items.find((item) => item.revisionId === mergedRevisionId)?.sources)
      .toEqual(['saved_draft', 'report']);
    expect(items.find((item) => item.revisionId === reportOnlyRevisionId)?.unlockedReportIds)
      .toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain('PORTFOLIO_INNER_MALFORMED_');
  }, 120_000);
});

function itemId(item: { revisionId: string }) {
  return item.revisionId;
}
