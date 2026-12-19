import type { ReportComparison } from '@/lib/grading/report-detail';
import { splitEssayParagraphs } from '@/lib/grading/evidence';
import type { CriterionReport, GradingInput, GradingReport } from '@/lib/grading/schema';
import { StatusMessage } from '@/components/ui/status-message';

const criterionOrder = ['A', 'B', 'C', 'D'] as const;

type ReportResponse = GradingReport['responses'][number];
type Paper1Input = Extract<GradingInput, { assessmentType: 'paper1' }>;

function paragraphRows(current: string, previous: string) {
  const currentParagraphs = splitEssayParagraphs(current);
  const previousParagraphs = splitEssayParagraphs(previous);
  return Array.from({ length: Math.max(currentParagraphs.length, previousParagraphs.length) }, (_, index) => ({
    paragraph: index + 1,
    current: currentParagraphs[index] ?? '',
    previous: previousParagraphs[index] ?? '',
  }));
}

function ParagraphComparison({ current, previous }: { current: string; previous: string }) {
  return (
    <div className="version-comparison__paragraphs">
      {paragraphRows(current, previous).map((row) => (
        <div className="version-comparison__paragraph" data-paragraph={row.paragraph} key={row.paragraph}>
          <span>第 {row.paragraph} 段</span>
          <div><h4>当前稿</h4><p>{row.current || '此版无对应段落'}</p></div>
          <div><h4>上一份</h4><p>{row.previous || '此版无对应段落'}</p></div>
        </div>
      ))}
    </div>
  );
}

function MaterialField({ label, current, previous }: { label: string; current: string; previous: string }) {
  return (
    <div className="version-comparison__material">
      <h4>{label}</h4>
      <div><span>当前稿</span><p>{current || '此版无对应内容'}</p></div>
      <div><span>上一份</span><p>{previous || '此版无对应内容'}</p></div>
    </div>
  );
}

function CriterionComparison({ current, previous }: { current?: ReportResponse; previous?: ReportResponse }) {
  const currentCriteria = new Map<string, CriterionReport>((current?.criteria ?? []).map((criterion) => [criterion.criterion, criterion]));
  const previousCriteria = new Map<string, CriterionReport>((previous?.criteria ?? []).map((criterion) => [criterion.criterion, criterion]));
  return (
    <div className="version-comparison__table-wrap">
      <table>
        <thead><tr><th>标准</th><th>当前稿</th><th>上一份</th><th>差值</th></tr></thead>
        <tbody>
          {criterionOrder.map((criterion) => {
            const currentCriterion = currentCriteria.get(criterion);
            const previousCriterion = previousCriteria.get(criterion);
            const difference = currentCriterion && previousCriterion ? currentCriterion.score - previousCriterion.score : null;
            return (
              <tr data-criterion={criterion} key={criterion}>
                <th>标准 {criterion}</th>
                <td>{currentCriterion ? `${currentCriterion.score} / ${currentCriterion.maxScore}` : '—'}</td>
                <td>{previousCriterion ? `${previousCriterion.score} / ${previousCriterion.maxScore}` : '—'}</td>
                <td>{difference === null ? '—' : `${difference >= 0 ? '+' : ''}${difference}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function responseIndexes(current: Paper1Input, previous: Paper1Input, report: GradingReport, previousReport: GradingReport) {
  return [...new Set([
    ...current.responses.map((_, index) => index),
    ...previous.responses.map((_, index) => index),
    ...report.responses.map((response) => response.responseIndex),
    ...previousReport.responses.map((response) => response.responseIndex),
  ])].sort((left, right) => left - right);
}

function Paper1Comparison({ current, previous, report, previousReport }: {
  current: Paper1Input;
  previous: Paper1Input;
  report: GradingReport;
  previousReport: GradingReport;
}) {
  const currentResponses = new Map(report.responses.map((response) => [response.responseIndex, response]));
  const previousResponses = new Map(previousReport.responses.map((response) => [response.responseIndex, response]));
  return (
    <>
      {responseIndexes(current, previous, report, previousReport).map((responseIndex) => {
        const currentResponse = current.responses[responseIndex];
        const previousResponse = previous.responses[responseIndex];
        return (
          <article className="version-comparison__response" data-comparison-response={responseIndex} key={responseIndex}>
            <h3>应答 {responseIndex + 1}</h3>
            <MaterialField label="被分析原文" current={currentResponse?.sourceText ?? ''} previous={previousResponse?.sourceText ?? ''} />
            <MaterialField label="引导题" current={currentResponse?.guidingQuestion ?? ''} previous={previousResponse?.guidingQuestion ?? ''} />
            <ParagraphComparison current={currentResponse?.content ?? ''} previous={previousResponse?.content ?? ''} />
            <CriterionComparison current={currentResponses.get(responseIndex)} previous={previousResponses.get(responseIndex)} />
          </article>
        );
      })}
    </>
  );
}

function materialsChanged(current: GradingInput, previous: GradingInput, report: GradingReport, previousReport: GradingReport) {
  if (current.assessmentType !== previous.assessmentType || current.level !== previous.level) return true;
  if (report.assessmentType !== previousReport.assessmentType || report.level !== previousReport.level) return true;
  if (current.assessmentType === 'paper2' && previous.assessmentType === 'paper2') {
    return current.question !== previous.question
      || current.works.some((work, index) => work !== previous.works[index]);
  }
  if (current.assessmentType !== 'paper1' || previous.assessmentType !== 'paper1') return true;
  const indexes = responseIndexes(current, previous, report, previousReport);
  return indexes.some((index) => {
    const currentResponse = current.responses[index];
    const previousResponse = previous.responses[index];
    return !currentResponse || !previousResponse
      || currentResponse.sourceText !== previousResponse.sourceText
      || currentResponse.guidingQuestion !== previousResponse.guidingQuestion;
  });
}

export function VersionComparison({ current, report, comparison }: {
  current: GradingInput | null;
  report: GradingReport;
  comparison: ReportComparison | null;
}) {
  if (!current || !comparison) return null;
  const previous = comparison.previous.gradingInput;
  const previousReport = comparison.previous.report;
  const changed = materialsChanged(current, previous, report, previousReport);
  return (
    <section className="version-comparison no-print" aria-labelledby="version-comparison-heading">
      <div className="section-heading">
        <p className="eyebrow">当前稿 / 第 {comparison.previousRevisionNumber} 稿</p>
        <h2 id="version-comparison-heading">与上一份已解锁报告对照</h2>
        <p>两版 AI 非官方评估结果。分差仅描述两版分数差异，不表示变化原因。</p>
      </div>
      {changed ? <StatusMessage tone="info">材料已变化，仅并列参考</StatusMessage> : null}
      {current.assessmentType !== previous.assessmentType ? null : current.assessmentType === 'paper1' && previous.assessmentType === 'paper1' ? (
        <Paper1Comparison current={current} previous={previous} report={report} previousReport={previousReport} />
      ) : current.assessmentType === 'paper2' && previous.assessmentType === 'paper2' ? (
        <article className="version-comparison__response" data-comparison-response="0">
          <h3>比较论文</h3>
          <MaterialField label="所答题目" current={current.question} previous={previous.question} />
          <MaterialField label="作品" current={current.works.join(' × ')} previous={previous.works.join(' × ')} />
          <ParagraphComparison current={current.content} previous={previous.content} />
          <CriterionComparison current={report.responses.find((response) => response.responseIndex === 0)} previous={previousReport.responses.find((response) => response.responseIndex === 0)} />
        </article>
      ) : null}
    </section>
  );
}
