import Link from 'next/link';

export interface RevisionHistoryItem {
  id: string;
  revisionNumber: number;
  totalScore: number;
  maxScore: number;
  createdAt: string;
}

export function RevisionHistory({ totalScore, history, previousReportId = null }: {
  reportId: string;
  totalScore: number;
  history: RevisionHistoryItem[];
  previousReportId?: string | null;
}) {
  const previous = previousReportId ? history.find((item) => item.id === previousReportId) : undefined;
  const improvement = previous ? totalScore - previous.totalScore : null;

  return (
    <aside className="revision-history" aria-labelledby="history-heading">
      <h2 id="history-heading">修改轨迹</h2>
      {improvement !== null ? <p className={improvement >= 0 ? 'form-success' : 'form-error'}>比上一稿 {improvement >= 0 ? '+' : ''}{improvement} 分</p> : null}
      <ol>
        {history.map((item) => (
          <li key={item.id}><span>第 {item.revisionNumber} 稿</span><strong>{item.totalScore} / {item.maxScore}</strong><Link href={`/reports/${item.id}`}>查看报告</Link></li>
        ))}
      </ol>
    </aside>
  );
}
