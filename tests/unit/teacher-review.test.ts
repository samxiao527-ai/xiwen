import { describe, expect, it } from 'vitest';
import type { GradingReport } from '@/lib/grading/schema';
import {
  analyzeTeacherReview,
  parseTeacherScoresCsv,
  prepareTeacherReview,
  renderTeacherPacket,
  renderTeacherScoresCsv,
  renderReviewReport,
} from '@/lib/teacher-review';

function makeManifest(count = 10) {
  return {
    realStudentEssaysConfirmed: true,
    essays: Array.from({ length: count }, (_, index) => ({
      sourceLabel: `含有学生姓名的原始文件-${index + 1}.docx`,
      gradingInput: {
        course: 'language_literature' as const,
        level: 'SL' as const,
        assessmentType: 'paper1' as const,
        responses: [{
          sourceText: `第 ${index + 1} 篇被分析原文。`.repeat(5),
          guidingQuestion: '作者的选择如何建构意义？',
          content: `第 ${index + 1} 篇学生作文正文，包含可独立评价的论述。`.repeat(10),
        }],
      },
    })),
  };
}

function teacherScores(preparation: ReturnType<typeof prepareTeacherReview>, score = { A: 4, B: 3, C: 4, D: 3 }) {
  return preparation.teacherRows.map((row) => ({ ...row, ...score, comment: '独立盲评，证据充分。' }));
}

function aiReports(preparation: ReturnType<typeof prepareTeacherReview>, teacherRows: ReturnType<typeof teacherScores>) {
  return Object.fromEntries(preparation.essays.map((essay) => {
    const rows = teacherRows.filter((row) => row.reviewId === essay.reviewId);
    const responses = rows.map((row) => ({
      responseIndex: row.responseIndex,
      score: row.A + row.B + row.C + row.D,
      maxScore: 20,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion,
        score: row[criterion],
        maxScore: 5,
        reason: '真实模型报告占位。',
        strengths: [],
        citations: [],
        essayEvidence: { paragraph: 1, excerpt: '原文证据' },
      })),
    }));
    const report: GradingReport = {
      userId: 'teacher-review',
      assessmentType: 'paper1',
      level: 'SL',
      totalScore: responses.reduce((sum, response) => sum + response.score, 0),
      maxScore: 20,
      responses,
      suggestions: [],
      nextTime: '继续修改。',
    };
    return [essay.reviewId, report];
  }));
}

const attestation = {
  reviewerName: '张老师',
  reviewedAt: '2026-12-02',
  independentBlindReview: true,
  notes: '未查看 AI 分数，依据官方细则独立完成。',
};

describe('教师复核准备', () => {
  it('按顺序匿名编号，教师评分表不带原始文件名', () => {
    const preparation = prepareTeacherReview(makeManifest(2));
    expect(preparation.essays.map((essay) => essay.reviewId)).toEqual(['R001', 'R002']);
    expect(renderTeacherScoresCsv(preparation)).not.toContain('含有学生姓名');
    expect(renderTeacherScoresCsv(preparation)).toContain('R001');
  });

  it('教师材料包含作文与官方细则，但不包含原始文件名或 AI 分数', () => {
    const preparation = prepareTeacherReview(makeManifest(1));
    const html = renderTeacherPacket(preparation);
    expect(html).toContain('第 1 篇学生作文正文');
    expect(html).toContain('分析与评价');
    expect(html).not.toContain('含有学生姓名');
    expect(html).not.toContain('AI 得分');
  });

  it('没有明确确认真实学生作文时拒绝生成复核集', () => {
    expect(() => prepareTeacherReview({ ...makeManifest(1), realStudentEssaysConfirmed: false }))
      .toThrow('真实学生作文');
  });
});

describe('人机评分一致性分析', () => {
  it('十篇有效盲评且各标准平均偏差不超过一分时通过', () => {
    const preparation = prepareTeacherReview(makeManifest());
    const scores = teacherScores(preparation);
    expect(analyzeTeacherReview({
      preparation,
      teacherRows: scores,
      aiReports: aiReports(preparation, scores),
      attestation,
    })).toMatchObject({ passed: true, reviewedEssays: 10, reviewedResponses: 10 });
  });

  it('不足十篇不能通过复核', () => {
    const preparation = prepareTeacherReview(makeManifest(9));
    const scores = teacherScores(preparation);
    expect(() => analyzeTeacherReview({
      preparation,
      teacherRows: scores,
      aiReports: aiReports(preparation, scores),
      attestation,
    })).toThrow('至少 10 篇');
  });

  it('任何标准平均绝对偏差超过一分都打回并列出离群项', () => {
    const preparation = prepareTeacherReview(makeManifest());
    const scores = teacherScores(preparation);
    const reports = aiReports(preparation, scores);
    for (const report of Object.values(reports)) report.responses[0].criteria[0].score = 2;
    const summary = analyzeTeacherReview({ preparation, teacherRows: scores, aiReports: reports, attestation });
    expect(summary.passed).toBe(false);
    expect(summary.criteria.find((item) => item.criterion === 'A')?.meanAbsoluteError).toBe(2);
    expect(summary.gateFailures.join(' ')).toContain('A');
    expect(summary.outliers.length).toBeGreaterThan(0);
  });

  it('没有教师独立盲评确认时拒绝出报告', () => {
    const preparation = prepareTeacherReview(makeManifest());
    const scores = teacherScores(preparation);
    expect(() => analyzeTeacherReview({
      preparation,
      teacherRows: scores,
      aiReports: aiReports(preparation, scores),
      attestation: { ...attestation, independentBlindReview: false },
    })).toThrow('独立盲评');
  });

  it('分数越界或缺少 AI 报告时拒绝计算', () => {
    const preparation = prepareTeacherReview(makeManifest());
    const scores = teacherScores(preparation);
    scores[0].A = 6;
    expect(() => analyzeTeacherReview({
      preparation,
      teacherRows: scores,
      aiReports: aiReports(preparation, teacherScores(preparation)),
      attestation,
    })).toThrow('分数');
    const validScores = teacherScores(preparation);
    const reports = aiReports(preparation, validScores);
    delete reports.R001;
    expect(() => analyzeTeacherReview({ preparation, teacherRows: validScores, aiReports: reports, attestation }))
      .toThrow('AI 报告');
  });
});

describe('复核表格与报告', () => {
  it('CSV 能保留中文、逗号、引号与换行', () => {
    const preparation = prepareTeacherReview(makeManifest(1));
    const csv = renderTeacherScoresCsv(preparation);
    const [row] = parseTeacherScoresCsv(csv);
    expect(row.reviewId).toBe('R001');
    expect(row.comment).toBe('');
    const rendered = renderTeacherScoresCsv(preparation, [{ ...teacherScores(preparation)[0], comment: '有逗号，有“引号”\n还有第二行' }]);
    expect(parseTeacherScoresCsv(rendered)[0].comment).toBe('有逗号，有“引号”\n还有第二行');
  });

  it('最终报告包含门槛结论与逐项指标，不泄露作文正文', () => {
    const preparation = prepareTeacherReview(makeManifest());
    const scores = teacherScores(preparation);
    const summary = analyzeTeacherReview({ preparation, teacherRows: scores, aiReports: aiReports(preparation, scores), attestation });
    const markdown = renderReviewReport(summary);
    expect(markdown).toContain('通过');
    expect(markdown).toContain('Criterion A');
    expect(markdown).not.toContain('学生作文正文');
  });
});
