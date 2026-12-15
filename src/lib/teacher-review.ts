import { z } from 'zod';
import { GUIDE_VERSION, type AssessmentType, type Level } from '@/lib/domain';
import { gradingInputSchema, type GradingInput, type GradingReport } from '@/lib/grading/schema';
import { getLockedRubric } from '@/lib/knowledge/rubrics';

const manifestSchema = z.object({
  realStudentEssaysConfirmed: z.boolean().refine((value) => value, '必须确认输入均为已获授权的真实学生作文'),
  essays: z.array(z.object({
    sourceLabel: z.string().trim().min(1).max(200),
    gradingInput: gradingInputSchema,
  })).min(1).max(20),
});

export interface PreparedReviewEssay {
  reviewId: string;
  sourceLabel: string;
  gradingInput: GradingInput;
}

export interface TeacherScoreTemplateRow {
  reviewId: string;
  responseIndex: number;
  paper: 'Paper 1' | 'Paper 2';
  level: Level;
}

export type TeacherScoreCsvRow = TeacherScoreTemplateRow & {
  A?: number | string;
  B?: number | string;
  C?: number | string;
  D?: number | string;
  comment?: string;
};

export interface TeacherReviewPreparation {
  essays: PreparedReviewEssay[];
  teacherRows: TeacherScoreTemplateRow[];
}

export interface ReviewAttestation {
  reviewerName: string;
  reviewedAt: string;
  independentBlindReview: boolean;
  notes?: string;
}

interface CriterionAggregate {
  differences: number[];
}

export interface TeacherReviewSummary {
  passed: boolean;
  manualReview: 'completed';
  reviewerName: string;
  reviewedAt: string;
  reviewedEssays: number;
  reviewedResponses: number;
  criteria: Array<{
    criterion: 'A' | 'B' | 'C' | 'D';
    count: number;
    meanAbsoluteError: number;
    bias: number;
    exactRate: number;
    withinOneRate: number;
  }>;
  total: {
    meanAbsoluteError: number;
    bias: number;
    pearsonCorrelation: number | null;
  };
  outliers: Array<{
    reviewId: string;
    responseIndex: number;
    criterion: string;
    teacherScore: number;
    aiScore: number;
    difference: number;
  }>;
  gateFailures: string[];
}

export function prepareTeacherReview(rawManifest: unknown): TeacherReviewPreparation {
  const manifest = manifestSchema.parse(rawManifest);
  const essays: PreparedReviewEssay[] = manifest.essays.map((essay, index) => ({
    reviewId: `R${String(index + 1).padStart(3, '0')}`,
    sourceLabel: essay.sourceLabel,
    gradingInput: essay.gradingInput,
  }));
  const teacherRows = essays.flatMap((essay): TeacherScoreTemplateRow[] => {
    const responseCount = essay.gradingInput.assessmentType === 'paper1' ? essay.gradingInput.responses.length : 1;
    return Array.from({ length: responseCount }, (_, responseIndex) => ({
      reviewId: essay.reviewId,
      responseIndex,
      paper: essay.gradingInput.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2',
      level: essay.gradingInput.level,
    }));
  });
  return { essays, teacherRows };
}

function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);
}

function renderRubric(assessmentType: AssessmentType, level: Level): string {
  const rubrics = getLockedRubric('language_literature', GUIDE_VERSION, assessmentType, level);
  return `<section class="rubric"><h2>${assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} · ${level} 官方评分细则</h2>${rubrics.map((rubric) => `
    <h3>Criterion ${escapeHtml(rubric.criterion)} · ${escapeHtml(rubric.title)}（满分 ${rubric.maxScore}）</h3>
    <table><tbody>${rubric.descriptors.map((item) => `<tr><td>${item.minScore}–${item.maxScore} 分</td><td>${escapeHtml(item.text)}</td><td>第 ${item.pageStart}–${item.pageEnd} 页</td></tr>`).join('')}</tbody></table>`).join('')}</section>`;
}

export function renderTeacherPacket(preparation: TeacherReviewPreparation): string {
  const rubricKeys = new Set<string>();
  const rubricSections: string[] = [];
  for (const essay of preparation.essays) {
    const key = `${essay.gradingInput.assessmentType}-${essay.gradingInput.level}`;
    if (!rubricKeys.has(key)) {
      rubricKeys.add(key);
      rubricSections.push(renderRubric(essay.gradingInput.assessmentType, essay.gradingInput.level));
    }
  }
  const essaySections = preparation.essays.map((essay) => {
    const input = essay.gradingInput;
    const responses = input.assessmentType === 'paper1'
      ? input.responses.map((response, responseIndex) => ({
        responseIndex,
        sourceText: response.sourceText,
        question: response.guidingQuestion,
        works: [] as string[],
        content: response.content,
      }))
      : [{ responseIndex: 0, sourceText: '', question: input.question, works: [...input.works], content: input.content }];
    return `<section class="essay"><h2>${essay.reviewId} · ${input.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} · ${input.level}</h2>${responses.map((response) => `
      <h3>应答 ${response.responseIndex + 1}</h3>
      ${response.sourceText ? `<h4>被分析原文</h4><div class="text">${escapeHtml(response.sourceText)}</div>` : ''}
      ${response.works.length ? `<p><strong>比较作品：</strong>${escapeHtml(response.works.join('、'))}</p>` : ''}
      <p><strong>${input.assessmentType === 'paper1' ? '引导题' : '论题'}：</strong>${escapeHtml(response.question)}</p>
      <h4>学生作文</h4><div class="text">${escapeHtml(response.content)}</div>
      <table class="scores"><thead><tr><th>Criterion</th><th>A</th><th>B</th><th>C</th><th>D</th></tr></thead><tbody><tr><th>教师评分</th><td></td><td></td><td></td><td></td></tr></tbody></table>
      <p><strong>评语与主要依据：</strong></p><div class="comment"></div>`).join('')}</section>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>析文 · 教师独立盲评材料</title><style>
  body{max-width:900px;margin:40px auto;padding:0 24px;color:#0f172a;font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif}h1{font-size:30px}h2{margin-top:36px;border-top:2px solid #4338ca;padding-top:20px}h3{margin-top:26px}h4{margin-bottom:6px}.instruction{background:#eef2ff;padding:18px 22px;border-radius:12px}.text{white-space:pre-wrap;border:1px solid #cbd5e1;border-radius:10px;padding:16px;margin:10px 0 18px}table{width:100%;border-collapse:collapse;margin:10px 0 22px;font-size:14px}th,td{border:1px solid #cbd5e1;padding:8px;vertical-align:top}th{background:#f1f5f9;text-align:left}.scores td{height:34px}.comment{height:110px;border:1px solid #cbd5e1;border-radius:10px}.essay{page-break-before:always}.rubric{page-break-before:always}@media print{body{max-width:none;margin:0;font-size:11pt}.instruction{border:1px solid #cbd5e1}}
  </style></head><body><h1>教师独立盲评材料</h1><div class="instruction"><strong>复核要求</strong><ol><li>在未查看任何 AI 分数、评语或报告的情况下独立评分。</li><li>只依据后附官方评分细则；每篇每个 Criterion 给整数分。</li><li>在评分表中填写分数，并写明主要判断依据。</li><li>完成后交回评分表和复核确认文件，再查看人机差异。</li></ol></div>${essaySections}${rubricSections}</body></html>`;
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function serializeCsv(rows: unknown[][]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function renderTeacherScoresCsv(
  preparation: TeacherReviewPreparation,
  completedRows?: TeacherScoreCsvRow[],
): string {
  const completed = new Map(completedRows?.map((row) => [`${row.reviewId}:${row.responseIndex}`, row]));
  const rows: TeacherScoreCsvRow[] = preparation.teacherRows.map((row) => completed.get(`${row.reviewId}:${row.responseIndex}`) ?? row);
  return serializeCsv([
    ['review_id', 'response_index', 'paper', 'level', 'A', 'B', 'C', 'D', 'comment'],
    ...rows.map((row) => [row.reviewId, row.responseIndex, row.paper, row.level, row.A ?? '', row.B ?? '', row.C ?? '', row.D ?? '', row.comment ?? '']),
  ]);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field === '') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error('评分 CSV 存在未闭合引号');
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows;
}

export function parseTeacherScoresCsv(text: string): TeacherScoreCsvRow[] {
  const rows = parseCsv(text);
  const headers = rows.shift() ?? [];
  const required = ['review_id', 'response_index', 'paper', 'level', 'A', 'B', 'C', 'D', 'comment'];
  if (required.some((header, index) => headers[index] !== header)) throw new Error('评分 CSV 表头不符合模板');
  return rows.filter((row) => row.some((cell) => cell !== '')).map((row) => ({
    reviewId: row[0] ?? '',
    responseIndex: Number(row[1]),
    paper: row[2] as 'Paper 1' | 'Paper 2',
    level: row[3] as Level,
    A: row[4] ?? '',
    B: row[5] ?? '',
    C: row[6] ?? '',
    D: row[7] ?? '',
    comment: row[8] ?? '',
  }));
}

function integerScore(value: unknown, maxScore: number, label: string): number {
  if (typeof value === 'string' && !value.trim()) throw new Error(`${label} 分数未填写`);
  const score = Number(value);
  if (!Number.isInteger(score) || score < 0 || score > maxScore) throw new Error(`${label} 分数须为 0–${maxScore} 的整数`);
  return score;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 2) return null;
  const xMean = mean(xs);
  const yMean = mean(ys);
  const numerator = xs.reduce((sum, value, index) => sum + (value - xMean) * (ys[index] - yMean), 0);
  const xVariance = xs.reduce((sum, value) => sum + (value - xMean) ** 2, 0);
  const yVariance = ys.reduce((sum, value) => sum + (value - yMean) ** 2, 0);
  if (xVariance === 0 || yVariance === 0) return null;
  return round(numerator / Math.sqrt(xVariance * yVariance));
}

export function analyzeTeacherReview(input: {
  preparation: TeacherReviewPreparation;
  teacherRows: unknown;
  aiReports: Record<string, GradingReport>;
  attestation: unknown;
}): TeacherReviewSummary {
  const attestation = z.object({
    reviewerName: z.string().trim().min(1, '请填写复核教师姓名'),
    reviewedAt: z.string().trim().min(1, '请填写复核日期'),
    independentBlindReview: z.boolean().refine((value) => value, '必须确认教师未看 AI 结果并完成独立盲评'),
    notes: z.string().optional(),
  }).parse(input.attestation);
  const { essays, teacherRows: expectedRows } = input.preparation;
  if (essays.length < 10) throw new Error('正式复核至少 10 篇真实学生作文');
  if (!Array.isArray(input.teacherRows)) throw new Error('教师评分表格式无效');

  const expected = new Map(expectedRows.map((row) => [`${row.reviewId}:${row.responseIndex}`, row]));
  const actual = new Map<string, { reviewId: string; responseIndex: number; A: number; B: number; C: number; D: number }>();
  for (const raw of input.teacherRows) {
    const row = raw as TeacherScoreCsvRow;
    const key = `${row.reviewId}:${Number(row.responseIndex)}`;
    const template = expected.get(key);
    if (!template) throw new Error(`评分表包含未知应答：${key}`);
    if (actual.has(key)) throw new Error(`评分表包含重复应答：${key}`);
    const maxAB = template.paper === 'Paper 2' ? 10 : 5;
    actual.set(key, {
      reviewId: row.reviewId,
      responseIndex: Number(row.responseIndex),
      A: integerScore(row.A, maxAB, `${key} A`),
      B: integerScore(row.B, maxAB, `${key} B`),
      C: integerScore(row.C, 5, `${key} C`),
      D: integerScore(row.D, 5, `${key} D`),
    });
  }
  for (const key of expected.keys()) {
    if (!actual.has(key)) throw new Error(`教师评分缺失：${key}`);
  }

  const aggregates: Record<'A' | 'B' | 'C' | 'D', CriterionAggregate> = {
    A: { differences: [] }, B: { differences: [] }, C: { differences: [] }, D: { differences: [] },
  };
  const outliers: TeacherReviewSummary['outliers'] = [];
  const teacherTotals: number[] = [];
  const aiTotals: number[] = [];

  for (const essay of essays) {
    const report = input.aiReports[essay.reviewId];
    if (!report) throw new Error(`${essay.reviewId} 缺少 AI 报告`);
    const expectedResponseCount = essay.gradingInput.assessmentType === 'paper1' ? essay.gradingInput.responses.length : 1;
    if (report.responses.length !== expectedResponseCount) throw new Error(`${essay.reviewId} AI 报告应答数量不符`);
    const teacherTotal = expectedRows.filter((row) => row.reviewId === essay.reviewId)
      .reduce((sum, row) => {
        const score = actual.get(`${row.reviewId}:${row.responseIndex}`);
        if (!score) throw new Error(`教师评分缺失：${row.reviewId}`);
        return sum + score.A + score.B + score.C + score.D;
      }, 0);
    teacherTotals.push(teacherTotal);
    aiTotals.push(report.totalScore);

    for (const response of report.responses) {
      const teacher = actual.get(`${essay.reviewId}:${response.responseIndex}`);
      if (!teacher) throw new Error(`教师评分缺失：${essay.reviewId} 应答 ${response.responseIndex + 1}`);
      for (const criterion of response.criteria) {
        const teacherScore = teacher[criterion.criterion];
        const difference = criterion.score - teacherScore;
        aggregates[criterion.criterion].differences.push(difference);
        if (Math.abs(difference) > 1) {
          outliers.push({
            reviewId: essay.reviewId,
            responseIndex: response.responseIndex,
            criterion: criterion.criterion,
            teacherScore,
            aiScore: criterion.score,
            difference,
          });
        }
      }
    }
  }

  const criteria = (['A', 'B', 'C', 'D'] as const).map((criterion) => {
    const differences = aggregates[criterion].differences;
    return {
      criterion,
      count: differences.length,
      meanAbsoluteError: round(mean(differences.map(Math.abs))),
      bias: round(mean(differences)),
      exactRate: round(differences.filter((value) => value === 0).length / differences.length),
      withinOneRate: round(differences.filter((value) => Math.abs(value) <= 1).length / differences.length),
    };
  });
  const totalDifferences = aiTotals.map((score, index) => score - teacherTotals[index]);
  const gateFailures = criteria.filter((item) => item.meanAbsoluteError > 1)
    .map((item) => `Criterion ${item.criterion} 平均绝对偏差 ${item.meanAbsoluteError} 分，超过 1 分`);
  return {
    passed: gateFailures.length === 0,
    manualReview: 'completed',
    reviewerName: attestation.reviewerName,
    reviewedAt: attestation.reviewedAt,
    reviewedEssays: essays.length,
    reviewedResponses: expectedRows.length,
    criteria,
    total: {
      meanAbsoluteError: round(mean(totalDifferences.map(Math.abs))),
      bias: round(mean(totalDifferences)),
      pearsonCorrelation: pearson(teacherTotals, aiTotals),
    },
    outliers,
    gateFailures,
  };
}

export function renderReviewReport(summary: TeacherReviewSummary): string {
  const conclusion = summary.passed ? '通过' : '未通过';
  return `# 析文 · 人机评分一致性复核报告\n\n`
    + `- 结论：**${conclusion}**\n- 复核教师：${summary.reviewerName}\n- 复核日期：${summary.reviewedAt}\n`
    + `- 真实作文：${summary.reviewedEssays} 篇；应答：${summary.reviewedResponses} 篇\n`
    + `- 教师已确认在未查看 AI 结果的情况下独立盲评。\n\n`
    + `## 各 Criterion 一致性\n\n| Criterion | 样本数 | 平均绝对偏差 | AI 平均偏高/偏低 | 完全一致率 | 相差不超过 1 分 |\n|---|---:|---:|---:|---:|---:|\n`
    + summary.criteria.map((item) => `| Criterion ${item.criterion} | ${item.count} | ${item.meanAbsoluteError} | ${item.bias} | ${(item.exactRate * 100).toFixed(1)}% | ${(item.withinOneRate * 100).toFixed(1)}% |`).join('\n')
    + `\n\n## 总分\n\n- 平均绝对偏差：${summary.total.meanAbsoluteError} 分\n- AI 平均偏高/偏低：${summary.total.bias} 分\n- Pearson 相关：${summary.total.pearsonCorrelation ?? '样本无变异，无法计算'}\n\n`
    + `## 门槛与后续\n\n${summary.gateFailures.length ? summary.gateFailures.map((item) => `- ${item}`).join('\n') : '- 各 Criterion 平均绝对偏差均不超过 1 分，达到预设门槛。'}\n`
    + `- 对偏差超过 1 分的 ${summary.outliers.length} 个评分点逐项复盘，再决定调整评分提示词或少样本示例。\n`
    + `- 本报告不披露学生原文或原始文件名；通过不代表 IB 官方认可，也不能替代教师最终评价。\n`;
}
