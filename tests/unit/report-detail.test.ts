import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GradingReport } from '@/lib/grading/schema';
import { getOwnedReportDetail } from '@/lib/grading/report-detail';

const report: GradingReport = {
  userId: 'owner', assessmentType: 'paper2', level: 'SL', totalScore: 20, maxScore: 30,
  responses: [], suggestions: [], nextTime: '继续。',
};

const validInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两部作品如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};

function adminWithInput(input: unknown, status: 'complete' | 'failed' = 'complete') {
  const reportQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        id: 'report-1', status, error: null, report,
        essay_revisions: { id: 'revision-1', essay_id: 'essay-1', input, essays: { title: '作文' } },
      },
      error: null,
    }),
  };
  const historyQuery = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
  const admin = {
    from: vi.fn((table: string) => table === 'reports' ? reportQuery : historyQuery),
  } as unknown as SupabaseClient;
  return { admin, reportQuery };
}

describe('本人报告详情的作文输入', () => {
  it('complete 报告返回通过标准校验的输入', async () => {
    const { admin, reportQuery } = adminWithInput(validInput);
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.gradingInput).toEqual(validInput);
    expect(reportQuery.select).toHaveBeenCalledWith(expect.stringContaining('input'));
    expect(reportQuery.eq).toHaveBeenCalledWith('user_id', 'owner');
  });

  it('旧数据或无效输入降级为 null 而不丢弃报告', async () => {
    const { admin } = adminWithInput({ content: '只有旧正文字段' });
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.report).toEqual(report);
    expect(detail?.gradingInput).toBeNull();
  });

  it('failed 报告不返回正文或报告内容', async () => {
    const { admin } = adminWithInput(validInput, 'failed');
    const detail = await getOwnedReportDetail(admin, 'owner', 'report-1');
    expect(detail?.report).toBeNull();
    expect(detail?.gradingInput).toBeNull();
  });
});
