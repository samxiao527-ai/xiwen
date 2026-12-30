'use client';

import Link from 'next/link';
import type { GradingReport } from '@/lib/grading/schema';
import { criterionTitles } from '@/lib/grading/criteria';
import type { WorkspaceResponse } from '@/lib/grading/report-workspace';

function fallbackOverallEvaluation(report: GradingReport, model: WorkspaceResponse, multipleResponses: boolean) {
  const strengths = model.response.criteria.flatMap((criterion) => criterion.strengths).slice(0, 3);
  const firstIssue = model.suggestions[0]?.suggestion.problem;
  const parts = [`当前总分 ${report.totalScore} / ${report.maxScore}。`];
  if (multipleResponses) parts.push(`当前应答 ${model.response.responseIndex + 1}：${model.response.score} / ${model.response.maxScore}。`);
  if (strengths.length) parts.push(`已经做好的地方：${strengths.join('；')}。`);
  if (firstIssue) parts.push(`优先改进：${firstIssue}。`);
  return parts.join('');
}

export function ReportDetailSection({ report, model, revisionId, sample }: {
  report: GradingReport;
  model: WorkspaceResponse;
  revisionId: string;
  sample: boolean;
}) {
  const multipleResponses = report.responses.length > 1;
  const responseIndex = model.response.responseIndex;
  const suggestions = model.suggestions.map((anchor) => anchor.suggestion);
  const overallEvaluation = report.overallEvaluation?.trim()
    || fallbackOverallEvaluation(report, model, multipleResponses);

  return (
    <section className="report-workspace__detail" aria-labelledby="report-detail-heading">
      <header className="report-workspace__detail-header">
        <h2 id="report-detail-heading">详细报告</h2>
      </header>

      <section className="report-workspace__overall-card" aria-labelledby="report-overall-heading">
        <div className="report-workspace__overall-score">
          <p className="report-workspace__detail-label">总分</p>
          <p className="report-workspace__total-score">{report.totalScore}<span> / {report.maxScore}</span></p>
          {multipleResponses ? (
            <p className="report-workspace__response-score">当前应答 {responseIndex + 1}：{model.response.score} / {model.response.maxScore}</p>
          ) : null}
        </div>
        <div className="report-workspace__overall-eval">
          <h3 id="report-overall-heading">总评</h3>
          <p>{overallEvaluation}</p>
        </div>
      </section>

      <section className="report-workspace__criteria-detail" aria-labelledby="report-criteria-heading">
        <h3 id="report-criteria-heading" className="report-workspace__detail-heading">四项评分标准</h3>
        <div className="report-workspace__criteria-grid">
          {model.response.criteria.map((criterion) => {
            const improvement = criterion.improvement
              ?? suggestions.find((suggestion) => suggestion.paragraph === criterion.essayEvidence.paragraph)?.action;
            const percent = Math.max(0, Math.min(100, Math.round((criterion.score / criterion.maxScore) * 100)));
            return (
              <article className="report-workspace__criterion-card" key={criterion.criterion} data-criterion={criterion.criterion}>
                <header className="report-workspace__criterion-head">
                  <div className="report-workspace__criterion-title">
                    <span className="report-workspace__criterion-code" aria-hidden="true">{criterion.criterion}</span>
                    <h4>{criterionTitles[criterion.criterion]}</h4>
                  </div>
                  <strong>{criterion.score} / {criterion.maxScore}</strong>
                </header>
                <span className="report-workspace__criterion-track" aria-hidden="true">
                  <i style={{ inlineSize: `${percent}%` }} />
                </span>
                <p className="report-workspace__criterion-reason">{criterion.reason}</p>
                {criterion.strengths.length ? (
                  <div className="report-workspace__criterion-block report-workspace__criterion-block--strength">
                    <h5>亮点</h5>
                    <p>{criterion.strengths.join('；')}</p>
                  </div>
                ) : null}
                {improvement ? (
                  <div className="report-workspace__criterion-block report-workspace__criterion-block--improve">
                    <h5>提升方向</h5>
                    <p>{improvement}</p>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>

      <section className="report-workspace__suggestions-detail" aria-labelledby="report-suggestions-heading">
        <h3 id="report-suggestions-heading" className="report-workspace__detail-heading">修改建议</h3>
        {suggestions.length ? (
          <ol className="report-workspace__suggestions-list">
            {suggestions.map((suggestion, index) => (
              <li className="report-workspace__suggestion-item" key={`${suggestion.responseIndex}:${suggestion.paragraph}:${index}`}>
                <span className="report-workspace__suggestion-index" aria-hidden="true">{index + 1}</span>
                <div className="report-workspace__suggestion-content">
                  <p className="report-workspace__suggestion-meta">
                    {multipleResponses ? `应答 ${suggestion.responseIndex + 1} · ` : ''}学生稿第 {suggestion.paragraph} 段
                  </p>
                  <h4>{suggestion.problem}</h4>
                  <p className="report-workspace__suggestion-action">具体改法：{suggestion.action}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : <p className="report-workspace__empty-copy">当前应答暂无修改建议。</p>}
      </section>

      <section className="report-workspace__next-step" aria-labelledby="report-next-heading">
        <div>
          <h3 id="report-next-heading">下一步</h3>
          <p>{report.nextTime}</p>
        </div>
        {!sample ? (
          <Link className="button button-primary" href={`/reports/new?revise=${revisionId}`}>按建议修改</Link>
        ) : null}
      </section>
    </section>
  );
}
