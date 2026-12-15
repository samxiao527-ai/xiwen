import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GradingReport } from '@/lib/grading/schema';
import { parseTeacherScoresCsv, prepareTeacherReview, renderTeacherScoresCsv } from '@/lib/teacher-review';
import { runTeacherReviewCli } from '../../scripts/teacher-review';

function manifest(count: number) {
  return {
    realStudentEssaysConfirmed: true,
    essays: Array.from({ length: count }, (_, index) => ({
      sourceLabel: `内部文件名-${index + 1}.docx`,
      gradingInput: {
        course: 'language_literature', level: 'SL', assessmentType: 'paper1',
        responses: [{
          sourceText: '被分析原文，用于测试完整复核流程。'.repeat(5),
          guidingQuestion: '作者如何建构意义？',
          content: `匿名学生正文 ${index + 1}，仅用于自动化流程测试。`.repeat(10),
        }],
      },
    })),
  };
}

function report(): GradingReport {
  return {
    userId: 'teacher-review', assessmentType: 'paper1', level: 'SL', totalScore: 16, maxScore: 20,
    responses: [{
      responseIndex: 0, score: 16, maxScore: 20,
      criteria: (['A', 'B', 'C', 'D'] as const).map((criterion) => ({
        criterion, score: 4, maxScore: 5, reason: '流程测试。', strengths: [], citations: [],
        essayEvidence: { paragraph: 1, excerpt: '匿名学生正文' },
      })),
    }],
    suggestions: [], nextTime: '继续修改。',
  };
}

async function setup(count: number) {
  const directory = await mkdtemp(join(tmpdir(), 'lexora-review-'));
  const input = join(directory, 'input.json');
  const work = join(directory, 'work');
  await writeFile(input, JSON.stringify(manifest(count)));
  expect(await runTeacherReviewCli(['prepare', '--input', input, '--out', work], { log: () => {} })).toBe(0);
  return { directory, input, work };
}

describe('教师复核命令行流程', () => {
  it('生成匿名材料并支持 AI 批改断点续跑', async () => {
    const { work } = await setup(1);
    const packet = await readFile(join(work, 'teacher-packet.html'), 'utf8');
    expect(packet).toContain('匿名学生正文');
    expect(packet).not.toContain('内部文件名');
    let calls = 0;
    const grade = async () => { calls += 1; return report(); };
    expect(await runTeacherReviewCli(['grade', '--work', work], { grade, log: () => {} })).toBe(0);
    expect(calls).toBe(1);
    expect(JSON.parse(await readFile(join(work, 'ai-reports', 'R001.json'), 'utf8')).totalScore).toBe(16);
    expect(await runTeacherReviewCli(['grade', '--work', work], { grade, log: () => {} })).toBe(0);
    expect(calls).toBe(1);
  });

  it('收齐十篇教师盲评和 AI 报告后生成一致性报告', async () => {
    const { input, work } = await setup(10);
    const preparation = prepareTeacherReview(JSON.parse(await readFile(input, 'utf8')));
    const rows = parseTeacherScoresCsv(await readFile(join(work, 'teacher-scores.csv'), 'utf8'))
      .map((row) => ({ ...row, A: 4, B: 4, C: 4, D: 4, comment: '独立盲评。' }));
    await writeFile(join(work, 'teacher-scores.csv'), renderTeacherScoresCsv(preparation, rows));
    await writeFile(join(work, 'teacher-attestation.json'), JSON.stringify({
      reviewerName: '张老师', reviewedAt: '2026-12-02', independentBlindReview: true,
    }));
    for (const essay of preparation.essays) {
      await writeFile(join(work, 'ai-reports', `${essay.reviewId}.json`), JSON.stringify(report()));
    }
    expect(await runTeacherReviewCli(['analyze', '--work', work], { log: () => {} })).toBe(0);
    const summary = JSON.parse(await readFile(join(work, 'review-summary.json'), 'utf8'));
    expect(summary).toMatchObject({ passed: true, reviewedEssays: 10, manualReview: 'completed' });
    expect(await readFile(join(work, 'review-report.md'), 'utf8')).toContain('结论：**通过**');
  });
});
