import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';
import { ReportAccessError } from '@/lib/entitlements/service';

const entitlementMocks = vi.hoisted(() => ({
  listFullAccessReportIds: vi.fn(),
  requireReportAccess: vi.fn(),
}));

vi.mock('@/lib/entitlements/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/entitlements/service')>();
  return {
    ...actual,
    listFullAccessReportIds: entitlementMocks.listFullAccessReportIds,
    requireReportAccess: entitlementMocks.requireReportAccess,
  };
});

const validInput: GradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两部作品如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};

function gradingReport(score: number, empty = false): GradingReport {
  return {
    userId: 'owner', assessmentType: 'paper2', level: 'SL', totalScore: score, maxScore: 30,
    responses: empty ? [] : [{
      responseIndex: 0, score, maxScore: 30,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion, score: 1, maxScore: criterion === 'A' || criterion === 'B' ? 10 : 5,
        reason: `标准 ${criterion} 评语`, strengths: [], citations: [],
        essayEvidence: { paragraph: 1, excerpt: '比较分析正文' },
      })),
    }],
    suggestions: [], nextTime: '继续。',
  };
}

const currentReport = gradingReport(20, true);
const previousReport = { ...gradingReport(18), nextTime: '上一份报告专属下一步' };

interface CandidateOptions {
  id?: string;
  revisionId?: string;
  revisionNumber?: number;
  revisionUserId?: string;
  reportUserId?: string;
  essayId?: string;
  status?: 'pending' | 'complete' | 'failed';
  createdAt?: string;
  score?: number;
}

function candidate({
  id = 'previous', revisionId = 'revision-1', revisionNumber = 1,
  revisionUserId = 'owner', reportUserId = 'owner', essayId = 'essay-1',
  status = 'complete', createdAt = '2026-01-01T00:00:00.000Z', score = 29,
}: CandidateOptions = {}) {
  return {
    id: revisionId, essay_id: essayId, user_id: revisionUserId, revision_number: revisionNumber,
    reports: [{ id, user_id: reportUserId, status, total_score: score, max_score: 30, created_at: createdAt }],
  };
}

function currentCandidate() {
  return candidate({ id: 'report-1', revisionId: 'revision-2', revisionNumber: 2, createdAt: '2026-01-02T00:00:00.000Z', score: 20 });
}

interface PreviousRowOptions {
  input?: unknown;
  report?: unknown;
  userId?: string;
  essayId?: string;
  revisionUserId?: string;
  id?: string;
  revisionId?: string;
  revisionNumber?: number;
}

function previousRow({
  input = validInput, report = previousReport, userId = 'owner', essayId = 'essay-1',
  revisionUserId = 'owner', revisionId = 'revision-1', revisionNumber = 1, id = 'previous',
}: PreviousRowOptions = {}) {
  return {
    id, user_id: userId, status: 'complete', error: null, report,
    essay_revisions: {
      id: revisionId, essay_id: essayId, user_id: revisionUserId, revision_number: revisionNumber,
      input, essays: { title: '作文' },
    },
  };
}

function adminWithInput(
  input: unknown,
  status: 'complete' | 'failed' = 'complete',
  revisions: Array<ReturnType<typeof candidate>> = [],
  previous: ReturnType<typeof previousRow> | null = null,
) {
  const currentRow = {
    id: 'report-1', user_id: 'owner', status, error: null, report: currentReport,
    essay_revisions: {
      id: 'revision-2', essay_id: 'essay-1', user_id: 'owner', revision_number: 2,
      input, essays: { title: '作文' },
    },
  };
  const reportQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn()
      .mockResolvedValueOnce({ data: currentRow, error: null })
      .mockResolvedValue({ data: previous, error: null }),
  };
  const historyQuery = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockResolvedValue({ data: revisions, error: null }),
  };
  const admin = {
    from: vi.fn((table: string) => table === 'reports' ? reportQuery : historyQuery),
  } as unknown as SupabaseClient;
  return { admin, reportQuery, historyQuery };
}

let fullAccessIds: Set<string>;

beforeEach(() => {
  fullAccessIds = new Set(['report-1']);
  entitlementMocks.listFullAccessReportIds.mockReset();
  entitlementMocks.listFullAccessReportIds.mockImplementation(async (
    _admin: SupabaseClient,
    userId: string,
    reportIds: string[],
  ) => {
    expect(userId).toBe('owner');
    return new Set(reportIds.filter((id) => fullAccessIds.has(id)));
  });
  entitlementMocks.requireReportAccess.mockReset();
  entitlementMocks.requireReportAccess.mockResolvedValue(undefined);
});

describe('本人报告详情的作文输入', () => {
  it('complete 报告返回通过标准校验的输入', async () => {
    const { admin, reportQuery } = adminWithInput(validInput);
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.gradingInput).toEqual(validInput);
    expect(reportQuery.select).toHaveBeenCalledWith(expect.stringContaining('input'));
    expect(reportQuery.select).toHaveBeenCalledWith(expect.stringContaining('revision_number'));
    expect(reportQuery.select).toHaveBeenCalledWith(expect.stringContaining('user_id'));
    expect(reportQuery.eq).toHaveBeenCalledWith('user_id', 'owner');
  });

  it('旧数据或无效输入降级为 null 而不丢弃报告', async () => {
    const { admin } = adminWithInput({ content: '只有旧正文字段' });
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.report).toEqual(currentReport);
    expect(detail?.gradingInput).toBeNull();
  });

  it('failed 报告不返回正文或报告内容', async () => {
    const { admin } = adminWithInput(validInput, 'failed');
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.report).toBeNull();
    expect(detail?.gradingInput).toBeNull();
  });
});

describe('报告历史授权与上一份选择', () => {
  it.each([
    ['locked', {}],
    ['released', {}],
    ['failed', { status: 'failed' as const, grantAccess: true }],
    ['pending', { status: 'pending' as const, grantAccess: true }],
    ['他人报告', { reportUserId: 'other', grantAccess: true }],
    ['他人 revision', { revisionUserId: 'other', grantAccess: true }],
    ['其他 essay', { essayId: 'essay-other', grantAccess: true }],
  ])('%s 旧报告不进入 history、comparison 或响应分数', async (_label, options) => {
    const { grantAccess = false, ...candidateOptions } = options;
    const previous = candidate(candidateOptions);
    const { admin, reportQuery, historyQuery } = adminWithInput(validInput, 'complete', [previous, currentCandidate()]);
    if (grantAccess) fullAccessIds.add('previous');
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.history.map((item) => item.id)).toEqual(['report-1']);
    expect(detail?.comparison).toBeNull();
    expect(JSON.stringify(detail)).not.toContain('"totalScore":29');
    expect(reportQuery.maybeSingle).toHaveBeenCalledTimes(1);
    const historySelection = historyQuery.select.mock.calls[0][0] as string;
    expect(historySelection).not.toContain('input');
    expect(historySelection).not.toMatch(/(?:^|[,(])report(?:,|\))/);
    expect(entitlementMocks.requireReportAccess).not.toHaveBeenCalled();
  });

  it('已解锁 previous 经独立授权后才返回完整报告和解析输入', async () => {
    fullAccessIds.add('previous');
    const { admin, reportQuery } = adminWithInput(validInput, 'complete', [currentCandidate(), candidate()], previousRow());
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.comparison).toEqual({
      previousReportId: 'previous', previousRevisionNumber: 1,
      previous: { report: previousReport, gradingInput: validInput },
    });
    expect(entitlementMocks.requireReportAccess).toHaveBeenCalledWith('owner', 'previous', admin);
    expect(reportQuery.maybeSingle).toHaveBeenCalledTimes(2);
  });

  it('同 revision 多报告按 created_at/id 稳定选择，查询数不随历史数量增长', async () => {
    const tiedA = candidate({ id: 'previous-a', revisionId: 'revision-1a', createdAt: '2026-01-01T00:00:00.000Z' });
    const tiedB = candidate({ id: 'previous', revisionId: 'revision-1', createdAt: '2026-01-01T00:00:00.000Z' });
    const many = Array.from({ length: 20 }, (_, index) => candidate({
      id: `future-${index}`, revisionId: `future-revision-${index}`, revisionNumber: index + 3,
      createdAt: `2026-02-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
    }));
    for (const id of ['previous-a', 'previous', ...many.map((item) => item.reports[0].id)]) fullAccessIds.add(id);
    const { admin, reportQuery } = adminWithInput(validInput, 'complete', [currentCandidate(), tiedB, ...many, tiedA], previousRow({ id: 'previous-a', revisionId: 'revision-1a' }));
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.comparison?.previousReportId).toBe('previous-a');
    expect(detail?.history.map((item) => item.id)).toEqual(['previous', 'previous-a', 'report-1', ...many.map((item) => item.reports[0].id)]);
    expect(entitlementMocks.listFullAccessReportIds).toHaveBeenCalledTimes(1);
    expect(entitlementMocks.requireReportAccess).toHaveBeenCalledTimes(1);
    expect(reportQuery.maybeSingle).toHaveBeenCalledTimes(2);
  });

  it('二次授权拒绝时不读取 previous 完整正文', async () => {
    fullAccessIds.add('previous');
    entitlementMocks.requireReportAccess.mockRejectedValue(new ReportAccessError('payment_required'));
    const { admin, reportQuery } = adminWithInput(validInput, 'complete', [candidate(), currentCandidate()], previousRow());
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.comparison).toBeNull();
    expect(reportQuery.maybeSingle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['无效输入', previousRow({ input: { content: '敏感无效旧输入' } }), '敏感无效旧输入'],
    ['无效报告', previousRow({ report: { secret: '无效报告秘密正文' } }), '无效报告秘密正文'],
    ['他人完整行', previousRow({ userId: 'other' }), previousReport.nextTime],
    ['跨 essay 完整行', previousRow({ essayId: 'essay-other' }), previousReport.nextTime],
    ['revision 不一致', previousRow({ revisionId: 'revision-other' }), previousReport.nextTime],
  ])('%s 安全降级且不泄露原始内容', async (_label, previous, secret) => {
    fullAccessIds.add('previous');
    const { admin } = adminWithInput(validInput, 'complete', [candidate(), currentCandidate()], previous);
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.comparison).toBeNull();
    expect(JSON.stringify(detail)).not.toContain(secret);
  });
});
