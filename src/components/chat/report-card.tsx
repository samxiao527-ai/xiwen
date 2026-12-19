'use client';

import { useEffect, useState } from 'react';
import type { GradingReport } from '@/lib/grading/schema';
import type { GradingInput } from '@/lib/grading/schema';
import type { ReportComparison } from '@/lib/grading/report-detail';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { ReportView, type RevisionHistoryItem } from '@/components/report-view';

interface ReportDetailPayload {
  id: string;
  status: string;
  error: string | null;
  report: GradingReport | null;
  title: string;
  revisionId: string;
  gradingInput: GradingInput | null;
  comparison: ReportComparison | null;
  history: RevisionHistoryItem[];
}

// 对话内报告卡：默认只给总分、首要问题与最多三条建议；完整报告收进原生 details，
// 需要时展开，导出/打印复用报告页同款 ReportView 与打印样式。
export function ReportCard({
  reportId,
  totalScore,
  maxScore,
}: {
  reportId: string;
  totalScore?: number | null;
  maxScore?: number | null;
}) {
  const [detail, setDetail] = useState<ReportDetailPayload | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [printTarget, setPrintTarget] = useState(false);
  const [focusedSuggestion, setFocusedSuggestion] = useState<string | null>(null);

  function handleFocusSuggestion(key: string) {
    setFocusedSuggestion(key);
    window.setTimeout(() => setFocusedSuggestion((current) => current === key ? null : current), 1200);
  }

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(`/api/reports/${reportId}`);
        const data = await response.json().catch(() => ({})) as { report?: ReportDetailPayload; error?: string };
        if (!response.ok || !data.report) throw new Error(data.error ?? '暂时无法读取完整报告');
        if (alive) setDetail(data.report);
      } catch (cause) {
        if (alive) setError(toUserErrorMessage(cause, 'operation'));
      }
    })();
    return () => { alive = false; };
  }, [reportId]);

  const score = totalScore ?? detail?.report?.totalScore ?? null;
  const max = maxScore ?? detail?.report?.maxScore ?? null;

  // 导出只作用于当前报告：先展开目标、加打印作用类，打印结束后恢复
  // 目标 details 的原状态，其他报告的阅读状态不受影响。
  function handlePrint() {
    const wasOpen = open;
    setOpen(true);
    setPrintTarget(true);
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      window.removeEventListener('afterprint', restore);
      setPrintTarget(false);
      setOpen(wasOpen);
    };
    window.addEventListener('afterprint', restore);
    // 真实浏览器中 print() 会阻塞事件循环直至打印对话框关闭，兜底计时器在关闭后触发；
    // 无对话框的环境（如测试）按时回退。两条路径幂等。
    window.setTimeout(restore, 3_000);
    window.setTimeout(() => window.print(), 60);
  }

  return (
    <article className={`report-card${printTarget ? ' report-print-target' : ''}`}>
      <p className="eyebrow">批改报告</p>
      <p className="report-card-score">{score ?? '—'} / {max ?? '—'}</p>
      {error ? <p role="alert" className="report-card-error">{error}</p> : null}
      {!detail && !error ? <p className="report-card-loading">正在读取完整报告…</p> : null}
      {detail?.report ? (
        <>
          <p className="report-problem">
            <strong>首要问题：</strong>
            {detail.report.suggestions[0]?.problem ?? '这份答卷目前没有需要优先指出的结构性问题。'}
          </p>
          {detail.report.suggestions.length ? (
            <ol className="report-suggestions">
              {detail.report.suggestions.slice(0, 3).map((suggestion, index) => {
                const key = `${suggestion.responseIndex}-${suggestion.paragraph}-${index}`;
                return (
                  <li
                    key={key}
                    className={focusedSuggestion === key ? 'is-focused' : ''}
                    onClick={() => handleFocusSuggestion(key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') handleFocusSuggestion(key); }}
                    aria-label={`第 ${index + 1} 条修改建议，应答 ${suggestion.responseIndex + 1} 第 ${suggestion.paragraph} 段`}
                  >
                    <strong>第 {index + 1} 条 · 应答 {suggestion.responseIndex + 1} 第 {suggestion.paragraph} 段</strong>
                    <p>{suggestion.problem}</p>
                    <p>{suggestion.action}</p>
                  </li>
                );
              })}
            </ol>
          ) : null}
          <div className="report-card-actions">
            <a className="button button-secondary" href={`/reports/${reportId}`}>报告页打开</a>
            <button
              type="button"
              className="button button-primary"
              onClick={handlePrint}
            >
              导出 PDF
            </button>
          </div>
          <details className="report-details" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>完整报告（逐条评分、建议与修改轨迹）</summary>
            <div className="report-details-body">
              <ReportView report={detail.report} reportId={reportId} title={detail.title} history={detail.history} revisionId={detail.revisionId} gradingInput={detail.gradingInput} comparison={detail.comparison} />
            </div>
          </details>
        </>
      ) : null}
    </article>
  );
}
