'use client';

import Link from 'next/link';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { Citation } from '@/lib/knowledge/types';
import type { GradingReport } from '@/lib/grading/schema';
import { criterionTitles } from '@/lib/grading/criteria';
import { citationLabel } from '@/lib/knowledge/citations';
import type { EvidenceAnchor, FeedbackTab, ReportAnchor, SuggestionAnchor, WorkspaceParagraph, WorkspaceResponse } from '@/lib/grading/report-workspace';

function anchorParagraph(anchor: ReportAnchor): number {
  return anchor.kind === 'evidence' ? anchor.criterion.essayEvidence.paragraph : anchor.suggestion.paragraph;
}

function LocateButton({ anchor, selected, onActivate }: {
  anchor: ReportAnchor;
  selected: boolean;
  onActivate: (anchor: ReportAnchor) => void;
}) {
  const subject = anchor.kind === 'evidence'
    ? `标准 ${anchor.criterion.criterion}`
    : `修改建议 ${anchor.displayIndex + 1}`;
  return (
    <button
      type="button"
      className="report-workspace__locate"
      aria-label={`定位原文：${subject}，第 ${anchorParagraph(anchor)} 段`}
      aria-pressed={selected}
      onClick={() => onActivate(anchor)}
    >定位原文</button>
  );
}

function UnavailableLocation() {
  return <p className="report-workspace__unavailable">此反馈无法定位到原文，内容仍可查看。</p>;
}

function EvidenceCard({ anchor, selected, inputUnavailable, onActivate, onCitation }: {
  anchor: EvidenceAnchor;
  selected: boolean;
  inputUnavailable: boolean;
  onActivate: (anchor: ReportAnchor) => void;
  onCitation: (citation: Citation) => void;
}) {
  const { criterion } = anchor;
  return (
    <article
      className="report-workspace__feedback-card"
      data-feedback-anchor={anchor.id}
      data-selected={selected}
      tabIndex={-1}
    >
      <div className="report-workspace__card-heading">
        <div>
          <p className="report-workspace__card-kicker">标准 {criterion.criterion} · 第 {criterion.essayEvidence.paragraph} 段</p>
          <h3>{criterionTitles[criterion.criterion]}</h3>
        </div>
        <strong>{criterion.score} / {criterion.maxScore}</strong>
      </div>
      {selected ? <span className="report-workspace__selected-badge">已选中</span> : null}
      <blockquote>“{criterion.essayEvidence.excerpt}”</blockquote>
      <p>{criterion.reason}</p>
      {criterion.strengths.length ? <p className="report-workspace__strength"><strong>亮点：</strong>{criterion.strengths.join('；')}</p> : null}
      {anchor.target ? <LocateButton anchor={anchor} selected={selected} onActivate={onActivate} /> : <UnavailableLocation />}
      {inputUnavailable ? <p className="report-workspace__unavailable">原文暂不可用。</p> : null}
      <div className="citation-links">
        {criterion.citations.map((item) => (
          <button type="button" key={item.chunkId} onClick={() => onCitation(item)}>{citationLabel(item)}</button>
        ))}
      </div>
    </article>
  );
}

function SuggestionCard({ anchor, selected, multipleResponses, onActivate }: {
  anchor: SuggestionAnchor & { paragraph?: WorkspaceParagraph };
  selected: boolean;
  multipleResponses: boolean;
  onActivate: (anchor: ReportAnchor) => void;
}) {
  const { suggestion } = anchor;
  return (
    <article
      className="report-workspace__feedback-card"
      data-feedback-anchor={anchor.id}
      data-selected={selected}
      tabIndex={-1}
    >
      <div className="report-workspace__card-heading">
        <div>
          <p className="report-workspace__card-kicker">建议 {anchor.displayIndex + 1} · {multipleResponses ? `应答 ${suggestion.responseIndex + 1} · ` : ''}第 {suggestion.paragraph} 段</p>
          <h3>{suggestion.problem}</h3>
        </div>
      </div>
      {selected ? <span className="report-workspace__selected-badge">已选中</span> : null}
      {anchor.paragraph ? (
        anchor.paragraph.text.length > 160 ? (
          <details className="report-workspace__suggestion-source">
            <summary>查看第 {suggestion.paragraph} 段原文</summary>
            <p>{anchor.paragraph.text}</p>
          </details>
        ) : <p className="report-workspace__suggestion-source"><strong>对应原文：</strong>{anchor.paragraph.text}</p>
      ) : <p className="report-workspace__unavailable">对应段落原文暂不可用。</p>}
      <p className="report-workspace__action"><strong>具体改法：</strong>{suggestion.action}</p>
      {anchor.target ? <LocateButton anchor={anchor} selected={selected} onActivate={onActivate} /> : <UnavailableLocation />}
    </article>
  );
}

function Overview({ report, model }: { report: GradingReport; model: WorkspaceResponse }) {
  const multipleResponses = report.responses.length > 1;
  return (
    <div className="report-workspace__overview">
      <section className="report-workspace__score-section" aria-labelledby="workspace-total-score">
        <p className="eyebrow">整篇报告总分</p>
        <h3 id="workspace-total-score" className="report-workspace__total-score">{report.totalScore} / {report.maxScore}</h3>
        {multipleResponses ? <p className="report-workspace__response-score">当前应答 {model.response.responseIndex + 1}：{model.response.score} / {model.response.maxScore}</p> : null}
        <ol className="report-workspace__criteria-summary">
          {model.response.criteria.map((criterion) => (
            <li key={criterion.criterion}>
              <span><strong>标准 {criterion.criterion}</strong> · {criterionTitles[criterion.criterion]}</span>
              <strong>{criterion.score} / {criterion.maxScore}</strong>
            </li>
          ))}
        </ol>
      </section>
      <section className="report-workspace__coach" aria-labelledby="workspace-coach-heading">
        <h3 id="workspace-coach-heading">教练先说问题</h3>
        <p>{model.suggestions[0]?.suggestion.problem ?? '当前应答没有需要优先指出的结构性问题。'}</p>
        <p><strong>下次注意：</strong>{report.nextTime}</p>
      </section>
      <section className="report-workspace__priority" aria-labelledby="workspace-priority-heading">
        <h3 id="workspace-priority-heading">优先修改建议</h3>
        {model.suggestions.length ? (
          <ol>
            {model.suggestions.map((anchor) => (
              <li key={anchor.id}>
                <strong>{multipleResponses ? `应答 ${anchor.suggestion.responseIndex + 1} · ` : ''}第 {anchor.suggestion.paragraph} 段</strong>
                <p>{anchor.suggestion.problem}</p>
                <p>{anchor.suggestion.action}</p>
              </li>
            ))}
          </ol>
        ) : <p className="report-workspace__empty-copy">当前应答暂无修改建议。</p>}
      </section>
    </div>
  );
}

export function FeedbackPanel({ report, model, activeTab, selectedAnchorId, revisionId, sample, onTabChange, onAnchorActivate, onCitation }: {
  report: GradingReport;
  model: WorkspaceResponse;
  activeTab: FeedbackTab;
  selectedAnchorId: string | null;
  revisionId: string;
  sample: boolean;
  onTabChange: (tab: FeedbackTab) => void;
  onAnchorActivate: (anchor: ReportAnchor) => void;
  onCitation: (citation: Citation) => void;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs: Array<{ id: FeedbackTab; label: string }> = [
    { id: 'overview', label: '总评' },
    { id: 'annotations', label: `段落批注 ${model.evidence.length}` },
    { id: 'suggestions', label: `修改建议 ${model.suggestions.length}` },
  ];
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTab);
  const nextSuggestion = model.suggestions[0];

  const [page, setPage] = useState<{ annotations: number; suggestions: number }>({ annotations: 0, suggestions: 0 });

  // 选中锚点变化时同步分页，使对应卡片立即渲染，便于父级滚动/聚焦。
  if (activeTab !== 'overview') {
    const list = activeTab === 'annotations' ? model.evidence : model.suggestions;
    const index = list.findIndex((anchor) => anchor.id === selectedAnchorId);
    if (index >= 0 && index !== page[activeTab]) {
      setPage((prev) => ({ ...prev, [activeTab]: index }));
    }
  }

  function changePage(tab: 'annotations' | 'suggestions', delta: number) {
    setPage((prev) => {
      const list = tab === 'annotations' ? model.evidence : model.suggestions;
      const next = Math.max(0, Math.min(list.length - 1, prev[tab] + delta));
      return { ...prev, [tab]: next };
    });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    onTabChange(tabs[nextIndex].id);
    const nextTab = tabRefs.current[nextIndex];
    nextTab?.focus();
    nextTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  return (
    <aside className="report-workspace__feedback-panel" data-mobile-panel="feedback" aria-labelledby="feedback-panel-heading">
      <header className="report-workspace__panel-header">
        <div>
          <p className="eyebrow">评分与修改</p>
          <h2 id="feedback-panel-heading">批改反馈</h2>
        </div>
        {report.responses.length > 1 ? <span>应答 {model.response.responseIndex + 1}</span> : null}
      </header>
      <div className="report-workspace__tabs" role="tablist" aria-label="批改反馈">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => { tabRefs.current[index] = element; }}
            type="button"
            role="tab"
            id={`report-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => onTabChange(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >{tab.label}</button>
        ))}
      </div>
      <div className="report-workspace__feedback-scroll" key={model.response.responseIndex}>
        <div
          className="report-workspace__tab-panel"
          role="tabpanel"
          id={`report-panel-${activeTab}`}
          aria-labelledby={`report-tab-${activeTab}`}
          tabIndex={0}
        >
          {activeTab === 'overview' ? <Overview report={report} model={model} /> : null}
          {activeTab === 'annotations' ? (
            <div className="report-workspace__card-stage">
              {model.evidence.length ? (
                <>
                  <EvidenceCard
                    anchor={model.evidence[page.annotations]}
                    selected={selectedAnchorId === model.evidence[page.annotations].id}
                    inputUnavailable={model.paragraphs.length === 0}
                    onActivate={onAnchorActivate}
                    onCitation={onCitation}
                  />
                  <div className="report-workspace__pagination">
                    <button
                      type="button"
                      className="report-workspace__pagination-button"
                      onClick={() => changePage('annotations', -1)}
                      disabled={page.annotations === 0}
                    >上一条</button>
                    <span className="report-workspace__pagination-count">{page.annotations + 1} / {model.evidence.length}</span>
                    <button
                      type="button"
                      className="report-workspace__pagination-button"
                      onClick={() => changePage('annotations', 1)}
                      disabled={page.annotations === model.evidence.length - 1}
                    >下一条</button>
                  </div>
                </>
              ) : <div className="report-workspace__empty"><h3>暂无段落批注</h3></div>}
            </div>
          ) : null}
          {activeTab === 'suggestions' ? (
            <div className="report-workspace__card-stage">
              {model.suggestions.length ? (
                <>
                  <SuggestionCard
                    anchor={{ ...model.suggestions[page.suggestions], paragraph: model.paragraphs[model.suggestions[page.suggestions].suggestion.paragraph - 1] }}
                    selected={selectedAnchorId === model.suggestions[page.suggestions].id}
                    multipleResponses={report.responses.length > 1}
                    onActivate={onAnchorActivate}
                  />
                  <div className="report-workspace__pagination">
                    <button
                      type="button"
                      className="report-workspace__pagination-button"
                      onClick={() => changePage('suggestions', -1)}
                      disabled={page.suggestions === 0}
                    >上一条</button>
                    <span className="report-workspace__pagination-count">{page.suggestions + 1} / {model.suggestions.length}</span>
                    <button
                      type="button"
                      className="report-workspace__pagination-button"
                      onClick={() => changePage('suggestions', 1)}
                      disabled={page.suggestions === model.suggestions.length - 1}
                    >下一条</button>
                  </div>
                </>
              ) : <div className="report-workspace__empty"><h3>暂无修改建议</h3><p>当前应答没有修改建议，可查看总评与段落批注。</p></div>}
            </div>
          ) : null}
        </div>
      </div>
      {!sample && nextSuggestion ? (
        <div className="report-workspace__next">
          <p>下一步：优先修改{report.responses.length > 1 ? `应答 ${nextSuggestion.suggestion.responseIndex + 1} ` : ''}第 {nextSuggestion.suggestion.paragraph} 段</p>
          <Link className="button button-primary" href={`/reports/new?revise=${revisionId}`}>按建议修改</Link>
        </div>
      ) : null}
      <span className="visually-hidden" aria-live="polite">当前标签：{tabs[activeIndex].label}</span>
    </aside>
  );
}
