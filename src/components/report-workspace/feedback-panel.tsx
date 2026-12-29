'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Citation } from '@/lib/knowledge/types';
import type { GradingReport } from '@/lib/grading/schema';
import { criterionTitles } from '@/lib/grading/criteria';
import { citationLabel } from '@/lib/knowledge/citations';
import type { EvidenceAnchor, FeedbackTab, ReportAnchor, SuggestionAnchor, WorkspaceParagraph, WorkspaceResponse } from '@/lib/grading/report-workspace';

type LocateTarget = 'source' | 'essay';
type Destination = LocateTarget | 'feedback';

function anchorEvidence(anchor: ReportAnchor, target: LocateTarget) {
  if (anchor.kind === 'evidence') {
    return target === 'source' ? anchor.criterion.sourceEvidence : anchor.criterion.essayEvidence;
  }
  return target === 'source' ? anchor.suggestion.sourceEvidence : anchor.suggestion.essayEvidence;
}

function anchorParagraph(anchor: ReportAnchor, target: LocateTarget): number | null {
  return anchorEvidence(anchor, target)?.paragraph
    ?? (target === 'essay' && anchor.kind === 'suggestion' ? anchor.suggestion.paragraph : null);
}

function LocateButton({ anchor, target, selected, onActivate }: {
  anchor: ReportAnchor;
  target: LocateTarget;
  selected: boolean;
  onActivate: (anchor: ReportAnchor, target: LocateTarget) => void;
}) {
  const subject = anchor.kind === 'evidence'
    ? `批注 ${anchor.displayIndex + 1}`
    : `建议 ${anchor.displayIndex + 1}`;
  const paragraph = anchorParagraph(anchor, target);
  // G7：按钮文案按答题对象命名，与实际目标面板一致——
  // source 目标是被分析原文面板，essay 目标始终是学生稿面板（Paper 2 也只有学生稿）。
  const action = target === 'source' ? '定位原文' : '定位学生稿';
  return (
    <button
      type="button"
      className="report-workspace__locate"
      aria-label={`${action}：${subject}，第 ${paragraph} 段`}
      aria-pressed={selected}
      onClick={() => onActivate(anchor, target)}
    >{action}</button>
  );
}

function EvidenceBlock({ anchor, target, paper1, inputUnavailable, selected, selectedDestination, onActivate }: {
  anchor: ReportAnchor;
  target: LocateTarget;
  paper1: boolean;
  inputUnavailable: boolean;
  selected: boolean;
  selectedDestination: Destination | null;
  onActivate: (anchor: ReportAnchor, target: LocateTarget) => void;
}) {
  const evidence = anchorEvidence(anchor, target);
  const location = target === 'source' ? anchor.sourceTarget : anchor.target;
  const subject = target === 'source' ? '被分析原文' : '学生稿';
  return (
    <section className="report-workspace__evidence" aria-label={`${subject}引证`}>
      <p className="report-workspace__evidence-label">
        {subject}引证{evidence ? ` · 第 ${evidence.paragraph} 段` : ''}
      </p>
      {evidence ? <blockquote>“{evidence.excerpt}”</blockquote> : null}
      {!evidence && target === 'source' && paper1 ? (
        <p className="report-workspace__unavailable">旧报告未保存原文引证，其余反馈仍可查看。</p>
      ) : null}
      {location ? (
        <LocateButton
          anchor={anchor}
          target={target}
          selected={selected && selectedDestination === target}
          onActivate={onActivate}
        />
      ) : evidence || target === 'essay' ? (
        <p className="report-workspace__unavailable">
          {inputUnavailable ? `${subject}暂不可用，无法定位。` : `${subject}引证段落越界，无法定位。`}
        </p>
      ) : null}
    </section>
  );
}

function EvidenceCard({ anchor, selected, selectedDestination, paper1, sourceUnavailable, essayUnavailable, onActivate, onCitation }: {
  anchor: EvidenceAnchor;
  selected: boolean;
  selectedDestination: Destination | null;
  paper1: boolean;
  sourceUnavailable: boolean;
  essayUnavailable: boolean;
  onActivate: (anchor: ReportAnchor, target: LocateTarget) => void;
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
          <p className="report-workspace__card-kicker">批注 {anchor.displayIndex + 1} · 学生稿第 {criterion.essayEvidence.paragraph} 段</p>
          <h3>{criterionTitles[criterion.criterion]}</h3>
        </div>
        <strong>{criterion.score} / {criterion.maxScore}</strong>
      </div>
      {selected ? <span className="report-workspace__selected-badge">已选中</span> : null}
      {paper1 ? (
        <EvidenceBlock anchor={anchor} target="source" paper1 selected={selected} selectedDestination={selectedDestination} inputUnavailable={sourceUnavailable} onActivate={onActivate} />
      ) : null}
      <EvidenceBlock anchor={anchor} target="essay" paper1={paper1} inputUnavailable={essayUnavailable} selected={selected} selectedDestination={selectedDestination} onActivate={onActivate} />
      <p>{criterion.reason}</p>
      {criterion.strengths.length ? <p className="report-workspace__strength">亮点：{criterion.strengths.join('；')}</p> : null}
      <div className="citation-links">
        {criterion.citations.map((item) => (
          <button type="button" key={item.chunkId} onClick={() => onCitation(item)}>{citationLabel(item)}</button>
        ))}
      </div>
    </article>
  );
}

function SuggestionCard({ anchor, selected, selectedDestination, paper1, sourceUnavailable, essayUnavailable, multipleResponses, onActivate }: {
  anchor: SuggestionAnchor & { paragraph?: WorkspaceParagraph };
  selected: boolean;
  selectedDestination: Destination | null;
  paper1: boolean;
  sourceUnavailable: boolean;
  essayUnavailable: boolean;
  multipleResponses: boolean;
  onActivate: (anchor: ReportAnchor, target: LocateTarget) => void;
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
          <p className="report-workspace__card-kicker">建议 {anchor.displayIndex + 1} · {multipleResponses ? `应答 ${suggestion.responseIndex + 1} · ` : ''}学生稿第 {suggestion.paragraph} 段</p>
          <h3>{suggestion.problem}</h3>
        </div>
      </div>
      {selected ? <span className="report-workspace__selected-badge">已选中</span> : null}
      {paper1 ? (
        <EvidenceBlock anchor={anchor} target="source" paper1 selected={selected} selectedDestination={selectedDestination} inputUnavailable={sourceUnavailable} onActivate={onActivate} />
      ) : null}
      <EvidenceBlock anchor={anchor} target="essay" paper1={paper1} inputUnavailable={essayUnavailable} selected={selected} selectedDestination={selectedDestination} onActivate={onActivate} />
      {anchor.paragraph ? (
        anchor.paragraph.text.length > 160 ? (
          <details className="report-workspace__suggestion-source">
            <summary>查看学生稿第 {suggestion.paragraph} 段</summary>
            <p>{anchor.paragraph.text}</p>
          </details>
        ) : <p className="report-workspace__suggestion-source">对应学生稿：{anchor.paragraph.text}</p>
      ) : <p className="report-workspace__unavailable">对应段落学生稿暂不可用。</p>}
      <p className="report-workspace__action">具体改法：{suggestion.action}</p>
    </article>
  );
}

function Overview({ report, model, onTabChange }: {
  report: GradingReport;
  model: WorkspaceResponse;
  onTabChange: (tab: FeedbackTab) => void;
}) {
  const multipleResponses = report.responses.length > 1;
  const nextSuggestion = model.suggestions[0];
  return (
    <div className="report-workspace__overview">
      <section className="report-workspace__score-section" aria-labelledby="workspace-total-score">
        <p className="eyebrow">整篇报告总分</p>
        <h3 id="workspace-total-score" className="report-workspace__total-score">{report.totalScore}<span> / {report.maxScore}</span></h3>
        {multipleResponses ? <p className="report-workspace__response-score">当前应答 {model.response.responseIndex + 1}：{model.response.score} / {model.response.maxScore}</p> : null}
        <ol className="report-workspace__criteria-summary">
          {model.response.criteria.map((criterion) => (
            <li key={criterion.criterion}>
              <span>{criterionTitles[criterion.criterion]}</span>
              <strong>{criterion.score} / {criterion.maxScore}</strong>
              <span className="report-workspace__criterion-track" aria-hidden="true">
                <i style={{ inlineSize: `${Math.max(0, Math.min(100, Math.round((criterion.score / criterion.maxScore) * 100)))}%` }} />
              </span>
            </li>
          ))}
        </ol>
      </section>
      <section className="report-workspace__coach" aria-labelledby="workspace-coach-heading">
        <h3 id="workspace-coach-heading">教练先说问题</h3>
        <p>{model.suggestions[0]?.suggestion.problem ?? '当前应答没有需要优先指出的结构性问题。'}</p>
        <p>下次注意：{report.nextTime}</p>
      </section>
      <section className="report-workspace__priority" aria-labelledby="workspace-next-heading">
        <h3 id="workspace-next-heading">下一步</h3>
        {model.suggestions.length ? (
          <>
            <p>
              {multipleResponses ? `应答 ${nextSuggestion.suggestion.responseIndex + 1} · ` : ''}
              优先修改学生稿第 {nextSuggestion.suggestion.paragraph} 段；共 {model.suggestions.length} 条建议（问题与具体改法）在「修改建议」页签。
            </p>
            <button
              type="button"
              className="button button-primary"
              onClick={() => onTabChange('suggestions')}
            >查看修改建议</button>
          </>
        ) : <p className="report-workspace__empty-copy">当前应答暂无修改建议。</p>}
      </section>
    </div>
  );
}

export function FeedbackPanel({ report, model, activeTab, selectedAnchorId, selectedDestination = null, revisionId, sample, onTabChange, onAnchorActivate, onCitation }: {
  report: GradingReport;
  model: WorkspaceResponse;
  activeTab: FeedbackTab;
  selectedAnchorId: string | null;
  selectedDestination?: Destination | null;
  revisionId: string;
  sample: boolean;
  onTabChange: (tab: FeedbackTab) => void;
  onAnchorActivate: (anchor: ReportAnchor, target: LocateTarget) => void;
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
  const [previousAnchorId, setPreviousAnchorId] = useState<string | null>(null);
  const pendingFocusAnchorId = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingFocusAnchorId.current) return;
    const frame = window.requestAnimationFrame(() => {
      const anchorId = pendingFocusAnchorId.current;
      pendingFocusAnchorId.current = null;
      if (!anchorId) return;
      const card = document.querySelector<HTMLElement>(`[data-feedback-anchor="${anchorId}"]`);
      if (!card) return;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [page]);

  // 仅在选中锚点变化时调整分页，让目标卡片在父级聚焦前完成渲染。
  if (activeTab !== 'overview' && previousAnchorId !== selectedAnchorId) {
    setPreviousAnchorId(selectedAnchorId);
    const list = activeTab === 'annotations' ? model.evidence : model.suggestions;
    const index = list.findIndex((anchor) => anchor.id === selectedAnchorId);
    if (index >= 0 && index !== page[activeTab]) {
      setPage({ ...page, [activeTab]: index });
    }
  }

  function changePage(tab: 'annotations' | 'suggestions', delta: number) {
    const list = tab === 'annotations' ? model.evidence : model.suggestions;
    const next = Math.max(0, Math.min(list.length - 1, page[tab] + delta));
    if (next === page[tab]) return;
    pendingFocusAnchorId.current = list[next].id;
    setPage({ ...page, [tab]: next });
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
        <h2 id="feedback-panel-heading">批改反馈</h2>
        <span className="report-workspace__panel-score">
          {report.level} · {report.responses.length > 1 ? `应答 ${model.response.responseIndex + 1} · ` : ''}{model.response.score} / {model.response.maxScore}
        </span>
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
          {activeTab === 'overview' ? <Overview report={report} model={model} onTabChange={onTabChange} /> : null}
          {activeTab === 'annotations' ? (
            <div className="report-workspace__card-stage">
              {model.evidence.length ? (
                <>
                  <EvidenceCard
                    anchor={model.evidence[page.annotations]}
                    selected={selectedAnchorId === model.evidence[page.annotations].id}
                    selectedDestination={selectedDestination}
                    paper1={report.assessmentType === 'paper1'}
                    sourceUnavailable={model.sourceParagraphs.length === 0}
                    essayUnavailable={model.paragraphs.length === 0}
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
                    <span className="report-workspace__pagination-count" aria-live="polite" aria-atomic="true">{page.annotations + 1} / {model.evidence.length}</span>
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
                    selectedDestination={selectedDestination}
                    paper1={report.assessmentType === 'paper1'}
                    sourceUnavailable={model.sourceParagraphs.length === 0}
                    essayUnavailable={model.paragraphs.length === 0}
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
                    <span className="report-workspace__pagination-count" aria-live="polite" aria-atomic="true">{page.suggestions + 1} / {model.suggestions.length}</span>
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
