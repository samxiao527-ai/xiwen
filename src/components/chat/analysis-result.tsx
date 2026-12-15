'use client';

import type { AnalysisResult } from '@/lib/analysis/schema';
import type { AnalysisScopeItem } from './analysis-scope-card';

const DIMENSION_LABELS: Record<string, string> = {
  argumentation: '论证',
  structure: '结构',
  textual_evidence: '文本证据',
  analysis: '分析',
  language: '语言',
};

const TREND_GROUPS: Array<{ key: 'improved' | 'persistent' | 'emerging'; label: string; hint: string }> = [
  { key: 'improved', label: '已改善的表现', hint: '近期相比之前有所进步' },
  { key: 'persistent', label: '持续存在的问题', hint: '多篇文章中反复出现' },
  { key: 'emerging', label: '新出现的问题', hint: '近期首次观察到' },
];

function originLabel(origin: string): string {
  return origin === 'saved_draft' ? '主动保存的草稿' : '已提交';
}

// 跨作文分析结果：所有覆盖数、证据、例外与趋势都直接渲染服务端 AnalysisResult，
// 聊天界面不做任何自行推断或重算。
export function AnalysisResultCard({ analysis }: { analysis: AnalysisResult }) {
  return (
    <section className="analysis-result" aria-label="跨作文分析结果">
      <p className="analysis-summary">
        {`本次逐篇阅读了你在 ${analysis.fromDate} 至 ${analysis.toDate} 保存的 ${analysis.readingList.length} 篇作文，以下结论来自作文原文；旧报告仅用于核对之前的反馈。`}
      </p>
      {analysis.complete ? (
        <p className="analysis-complete" role="status">全部分析完成</p>
      ) : (
        <div className="analysis-incomplete" role="alert">
          <p>本次分析不完整：部分作文未能读取。以下结论只覆盖已完成的部分，不会被保存为完整的长期结论。</p>
          {analysis.incomplete.length > 0 ? (
            <ul className="analysis-failures">
              {analysis.incomplete.map((failure) => <li key={failure}>{failure}</li>)}
            </ul>
          ) : null}
        </div>
      )}

      <details className="analysis-reading">
        <summary>本次阅读的作文（{analysis.readingList.length} 篇）</summary>
        <ol className="analysis-reading-list">
          {analysis.readingList.map((item: AnalysisScopeItem) => (
            <li key={item.revisionId}>
              《{item.title}》 · {item.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} {item.level} · 第 {item.revisionNumber} 稿 · {item.savedAt.slice(0, 10)}
              （{originLabel(item.origin)}）
            </li>
          ))}
        </ol>
      </details>

      {analysis.commonIssues.length > 0 ? (
        <section className="analysis-issues" aria-label="共同问题">
          <h3>共同问题</h3>
          <ol className="issue-list">
            {analysis.commonIssues.map((issue, index) => (
              <li className="issue" key={`${issue.problemKey ?? 'issue'}-${index}`}>
                <p className="issue-observation">{issue.observation}</p>
                <p className="issue-coverage">{issue.coverage.total} 篇中 {issue.coverage.count} 篇出现</p>
                <ul className="issue-evidence">
                  {issue.evidence.map((item, evidenceIndex) => (
                    <li key={`${item.revisionId}-${evidenceIndex}`}>
                      <span>《{item.title}》第 {item.paragraph} 段</span>
                      <span className="issue-excerpt">“{item.excerpt}”</span>
                    </li>
                  ))}
                </ul>
                {issue.explanation ? <p className="issue-explanation">为什么会这样：{issue.explanation}</p> : null}
                {issue.nextAction ? <p className="issue-action">下一步：{issue.nextAction}</p> : null}
                {issue.exceptions.length > 0 ? (
                  <p className="issue-exceptions">
                    不存在该问题的例外:{issue.exceptions.map((exception) => `《${exception.title}》`).join('、')}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {TREND_GROUPS.map((group) => {
        const items = analysis[group.key];
        if (items.length === 0) return null;
        return (
          <section className={`trend-group trend-${group.key}`} key={group.key} aria-label={group.label}>
            <h3>{group.label}</h3>
            <p className="trend-hint">{group.hint}</p>
            <ul>
              {items.map((item, index) => (
                <li key={`${item.revisionId}-${index}`}>
                  <span className="trend-dimension">{DIMENSION_LABELS[item.dimension] ?? item.dimension}</span>
                  《{item.title}》：{item.observation}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {analysis.coverage.length > 0 ? (
        <section className="analysis-coverage-block" aria-label="维度覆盖">
          <h3>维度覆盖</h3>
          <ul className="analysis-coverage">
            {analysis.coverage.map((item) => (
              <li key={item.dimension}>
                {DIMENSION_LABELS[item.dimension] ?? item.dimension} {item.essayCount}/{item.totalEssays} 篇
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="analysis-asof">以上结果对应截至 {new Date(analysis.asOf).toLocaleString('zh-CN', { hour12: false })} 的稿件快照；此后提交的稿件可另行分析。</p>
    </section>
  );
}
