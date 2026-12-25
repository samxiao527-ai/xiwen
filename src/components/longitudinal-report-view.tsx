'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { GradingReport } from '@/lib/grading/schema';
import type { ReportComparison } from '@/lib/grading/report-detail';
import type { Citation } from '@/lib/knowledge/types';
import { criterionTitles } from '@/lib/grading/criteria';
import { citationLabel } from '@/lib/knowledge/citations';
import { Button } from '@/components/ui/button';
import { CitationDrawer } from '@/components/citation-drawer';
import { RevisionHistory, type RevisionHistoryItem } from '@/components/revision-history';

export interface LongitudinalReportViewProps {
  report: GradingReport;
  reportId: string;
  title: string;
  history: RevisionHistoryItem[];
  revisionId: string;
  comparison?: ReportComparison | null;
  sample?: boolean;
}

export function LongitudinalReportView({ report, reportId, title, history, revisionId, comparison = null, sample = false }: LongitudinalReportViewProps) {
  const [citation, setCitation] = useState<Citation | null>(null);

  return (
    <>
      <Link className="report-back no-print" href="/reports/new"><ArrowLeft size={16} aria-hidden="true" />返回详细报告</Link>
      <div className="report-hero">
        <div>
          <p className="eyebrow">{report.assessmentType === 'paper1' ? 'Paper 1 文本分析' : 'Paper 2 比较论文'} · {report.level} · 2021 版评分细则 · AI 非官方评估</p>
          <h1>{report.totalScore} / {report.maxScore}</h1>
          <p className="report-title">{title}</p>
        </div>
        <div className="report-actions">
          {sample ? (
            <>
              <Link className="button button-secondary" href="/chat">免费答疑</Link>
              <Link className="button button-secondary" href="/reports/new">机构试点详细批改</Link>
            </>
          ) : (
            <>
              <Link className="button button-secondary" href={`/reports/new?revise=${revisionId}`}>修改这篇作文</Link>
              <Link className="button button-secondary" href={`/chat?report=${reportId}`}>在对话中继续讨论</Link>
            </>
          )}
          <Button onClick={() => window.print()}>导出 PDF</Button>
        </div>
      </div>

      <section className="coach-note">
        <h2>教练先说问题</h2>
        <p>{report.suggestions[0]?.problem ?? '这份答卷目前没有需要优先指出的结构性问题。'}</p>
        <p className="coach-next">下次注意：{report.nextTime}</p>
      </section>

      {report.responses.map((response) => (
        <section className="response-report" key={response.responseIndex} aria-labelledby={`response-heading-${response.responseIndex}`}>
          <div className="section-heading inline-heading">
            <h2 id={`response-heading-${response.responseIndex}`}>{report.responses.length > 1 ? `应答 ${response.responseIndex + 1}` : '逐条评分'}</h2>
            <span>{response.score} / {response.maxScore}</span>
          </div>
          <div className="criteria-list">
            {response.criteria.map((criterion) => (
              <article className="criterion" key={criterion.criterion}>
                <div className="criterion-score"><span>标准 {criterion.criterion}</span><strong>{criterion.score} / {criterion.maxScore}</strong></div>
                <div className="criterion-body">
                  <h3>{criterionTitles[criterion.criterion]}</h3>
                  <p>{criterion.reason}</p>
                  <p className="essay-evidence">原文证据 · 第 {criterion.essayEvidence.paragraph} 段：“{criterion.essayEvidence.excerpt}”</p>
                  {criterion.strengths.length ? <p className="criterion-strength">亮点：{criterion.strengths.join('；')}</p> : null}
                  <div className="citation-links">
                    {criterion.citations.map((item) => (
                      <button type="button" key={item.chunkId} onClick={() => setCitation(item)}>
                        {citationLabel(item)}
                      </button>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}

      <section className="suggestions" aria-labelledby="suggestions-heading">
        <p className="eyebrow">只改最重要的三件事</p>
        <h2 id="suggestions-heading">下一轮修改建议</h2>
        <ol>
          {report.suggestions.map((suggestion, index) => (
            <li key={`${suggestion.responseIndex}-${suggestion.paragraph}-${index}`}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <div>
                <strong>应答 {suggestion.responseIndex + 1} · 第 {suggestion.paragraph} 段</strong>
                <p>{suggestion.problem}</p>
                {suggestion.sourceEvidence ? (
                  <p className="essay-evidence">被分析原文引证 · 第 {suggestion.sourceEvidence.paragraph} 段：“{suggestion.sourceEvidence.excerpt}”</p>
                ) : null}
                {suggestion.essayEvidence ? (
                  <p className="essay-evidence">学生稿引证 · 第 {suggestion.essayEvidence.paragraph} 段：“{suggestion.essayEvidence.excerpt}”</p>
                ) : null}
                <p>{suggestion.action}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {sample ? null : <RevisionHistory reportId={reportId} totalScore={report.totalScore} history={history} previousReportId={comparison?.previousReportId} />}
      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />
    </>
  );
}
