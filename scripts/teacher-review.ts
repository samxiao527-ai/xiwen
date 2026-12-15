import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { gradeEssay } from '@/lib/grading/service';
import {
  analyzeTeacherReview,
  parseTeacherScoresCsv,
  prepareTeacherReview,
  renderReviewReport,
  renderTeacherPacket,
  renderTeacherScoresCsv,
} from '@/lib/teacher-review';
import { loadProjectEnv } from './env';

interface TeacherReviewCliDependencies {
  grade?: (input: GradingInput & { userId: string }) => Promise<GradingReport>;
  log?: (message: string) => void;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function option(args: string[], name: string, fallback?: string): string {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (!value || value.startsWith('--')) {
    if (fallback !== undefined) return fallback;
    throw new Error(`缺少参数 ${name}`);
  }
  return value;
}

async function readPreparation(work: string) {
  return prepareTeacherReview(JSON.parse(await readFile(resolve(work, 'private', 'review-manifest.json'), 'utf8')));
}

const guide = `# 教师复核工作区\n\n`
  + `## 隐私与分工\n\n`
  + `- 只把 teacher-packet.html 和空白的 teacher-scores.csv 交给复核教师。\n`
  + `- private/ 保存内部映射与作文输入，ai-reports/ 保存 AI 结果；在教师提交盲评前，二者都不得发给教师。\n`
  + `- 输入前必须移除学生姓名、学校、考号等身份信息，并确认具有内部复核授权。\n\n`
  + `## 执行顺序\n\n`
  + `1. 教师查看 teacher-packet.html，独立评分并填写 teacher-scores.csv。\n`
  + `2. 教师填写 teacher-attestation.json，确认未查看 AI 结果。\n`
  + `3. 负责人运行 npm run review:grade -- --work <本目录>，生成可断点续跑的 AI 报告。\n`
  + `4. 收齐教师评分与确认后运行 npm run review:analyze -- --work <本目录>。\n`
  + `5. 通过标准为至少 10 篇真实作文，且各 Criterion 平均绝对偏差均不超过 1 分。\n`
  + `6. 只有实际完成上述人工复核后，负责人才能设置 REAL_ESSAYS_REVIEWED=true。\n`;

async function prepare(args: string[], log: (message: string) => void): Promise<number> {
  const inputPath = resolve(option(args, '--input'));
  const out = resolve(option(args, '--out', 'review-output'));
  const raw = await readFile(inputPath, 'utf8');
  const preparation = prepareTeacherReview(JSON.parse(raw));
  await mkdir(resolve(out, 'private'), { recursive: true });
  await mkdir(resolve(out, 'ai-reports'), { recursive: true });
  await Promise.all([
    writeFile(resolve(out, 'private', 'review-manifest.json'), raw),
    writeFile(resolve(out, 'teacher-packet.html'), renderTeacherPacket(preparation)),
    writeFile(resolve(out, 'teacher-scores.csv'), renderTeacherScoresCsv(preparation)),
    writeFile(resolve(out, 'teacher-attestation.json'), JSON.stringify({
      reviewerName: '', reviewedAt: '', independentBlindReview: false, notes: '',
    }, null, 2)),
    writeFile(resolve(out, 'README.md'), guide),
    writeFile(resolve(out, '.gitignore'), 'private/\nai-reports/\nteacher-attestation.json\ngrading-errors.json\nreview-summary.json\nreview-report.md\n'),
  ]);
  log(`已生成 ${preparation.essays.length} 篇作文的匿名盲评材料：${out}`);
  return 0;
}

async function grade(args: string[], dependencies: TeacherReviewCliDependencies, log: (message: string) => void): Promise<number> {
  const work = resolve(option(args, '--work', 'review-output'));
  const preparation = await readPreparation(work);
  let grade = dependencies.grade;
  if (!grade) {
    loadProjectEnv();
    grade = (input) => gradeEssay(input);
  }
  const failed: string[] = [];
  for (const essay of preparation.essays) {
    const path = resolve(work, 'ai-reports', `${essay.reviewId}.json`);
    if (await exists(path)) {
      log(`${essay.reviewId} 已有 AI 报告，跳过`);
      continue;
    }
    try {
      const report = await grade({ ...essay.gradingInput, userId: 'teacher-review' });
      await writeFile(path, JSON.stringify(report, null, 2));
      log(`${essay.reviewId} AI 批改完成：${report.totalScore}/${report.maxScore}`);
    } catch (error) {
      failed.push(essay.reviewId);
      log(`${essay.reviewId} AI 批改失败（${error instanceof Error ? error.name : 'Error'}），可重新运行续跑`);
    }
  }
  if (failed.length > 0) {
    await writeFile(resolve(work, 'grading-errors.json'), JSON.stringify({ failed }, null, 2));
    return 1;
  }
  log('全部 AI 报告已生成');
  return 0;
}

async function analyze(args: string[], log: (message: string) => void): Promise<number> {
  const work = resolve(option(args, '--work', 'review-output'));
  const preparation = await readPreparation(work);
  const teacherRows = parseTeacherScoresCsv(await readFile(resolve(work, 'teacher-scores.csv'), 'utf8'));
  const attestation = JSON.parse(await readFile(resolve(work, 'teacher-attestation.json'), 'utf8'));
  const aiReports: Record<string, GradingReport> = {};
  for (const essay of preparation.essays) {
    const path = resolve(work, 'ai-reports', `${essay.reviewId}.json`);
    if (await exists(path)) aiReports[essay.reviewId] = JSON.parse(await readFile(path, 'utf8'));
  }
  const summary = analyzeTeacherReview({ preparation, teacherRows, aiReports, attestation });
  await Promise.all([
    writeFile(resolve(work, 'review-summary.json'), JSON.stringify(summary, null, 2)),
    writeFile(resolve(work, 'review-report.md'), renderReviewReport(summary)),
  ]);
  log(`复核报告已生成：${summary.passed ? '通过' : '未通过'}；${resolve(work, 'review-report.md')}`);
  return summary.passed ? 0 : 2;
}

export async function runTeacherReviewCli(
  args: string[],
  dependencies: TeacherReviewCliDependencies = {},
): Promise<number> {
  const log = dependencies.log ?? console.log;
  const [command, ...rest] = args;
  if (command === 'prepare') return prepare(rest, log);
  if (command === 'grade') return grade(rest, dependencies, log);
  if (command === 'analyze') return analyze(rest, log);
  throw new Error('用法：prepare --input <作文.json> [--out <目录>]；grade --work <目录>；analyze --work <目录>');
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  runTeacherReviewCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`教师复核命令失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
