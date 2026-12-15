'use client';

export interface AnalysisScopeItem {
  essayId: string;
  revisionId: string;
  revisionNumber: number;
  title: string;
  assessmentType: string;
  level: string;
  origin: string;
  savedAt: string;
}

// 分析前的范围确认：只列出服务端圈定的稿件快照；确认/取消以普通消息回给协调器裁决。
export function AnalysisScopeCard({
  asOf,
  fromDate,
  toDate,
  essayCount,
  readingList,
  singleEssay,
  onResolve,
}: {
  asOf: string;
  fromDate: string;
  toDate: string;
  essayCount: number;
  readingList: AnalysisScopeItem[];
  singleEssay: boolean;
  onResolve: (accept: boolean) => void;
}) {
  return (
    <section className="analysis-scope-card" aria-label="分析范围确认">
      <p>
        本次将逐篇阅读 <strong className="scope-count">{essayCount}</strong> 篇作文（{fromDate} 至 {toDate}，
        截至 {new Date(asOf).toLocaleString('zh-CN', { hour12: false })}）。以下清单固定本次分析的稿件快照，
        确认后新提交的稿件不会混入，也不读取未保存的临时输入。
      </p>
      <ul className="scope-list">
        {readingList.map((item) => (
          <li key={item.revisionId}>
            《{item.title}》 · {item.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} {item.level} · 第 {item.revisionNumber} 稿 · {item.savedAt.slice(0, 10)}
            （{item.origin === 'saved_draft' ? '主动保存的草稿' : '已提交'}）
          </li>
        ))}
      </ul>
      {singleEssay ? (
        <p className="scope-single">只有一篇作文，只能给出单篇观察，不能称为共同问题。</p>
      ) : null}
      <div className="scope-actions">
        <button type="button" className="button button-primary" onClick={() => onResolve(true)}>确认开始分析</button>
        <button type="button" className="button button-secondary" onClick={() => onResolve(false)}>取消本次分析</button>
      </div>
    </section>
  );
}
