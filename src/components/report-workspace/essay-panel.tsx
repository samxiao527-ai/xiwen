'use client';

import { Fragment } from 'react';
import type { GradingReport } from '@/lib/grading/schema';
import type { EvidenceAnchor, ReportAnchor, WorkspaceParagraph, WorkspaceResponse } from '@/lib/grading/report-workspace';
import { criterionTitles } from '@/lib/grading/criteria';

type TextSide = 'source' | 'essay';

// 同一段落行内批注胶囊超过该数量时，把胶囊聚合到段尾（原位保留 <mark> 锚点供定位跳转）。
export const EVIDENCE_INLINE_LIMIT = 2;

function anchorTarget(anchor: ReportAnchor, side: TextSide) {
  return side === 'source' ? anchor.sourceTarget : anchor.target;
}

function AnchorMarker({ anchor, side, selected, onActivate }: {
  anchor: ReportAnchor;
  side: TextSide;
  selected: boolean;
  onActivate: (anchor: ReportAnchor) => void;
}) {
  const isEvidence = anchor.kind === 'evidence';
  const label = isEvidence
    ? `批注 ${anchor.displayIndex + 1} 评分证据`
    : `建议 ${anchor.displayIndex + 1}`;
  const markerAttribute = side === 'source'
    ? { 'data-source-marker': anchor.id }
    : { 'data-origin-marker': anchor.id };
  return (
    <button
      type="button"
      className={`report-workspace__marker report-workspace__marker--${anchor.kind}`}
      {...markerAttribute}
      aria-label={side === 'source' ? `被分析原文：${label}` : label}
      aria-pressed={selected}
      onClick={() => onActivate(anchor)}
    >
      {isEvidence ? `批注${anchor.displayIndex + 1}` : `建议${anchor.displayIndex + 1}`}
    </button>
  );
}

function ParagraphContent({ paragraph, side, selectedAnchorId, onActivate }: {
  paragraph: WorkspaceParagraph;
  side: TextSide;
  selectedAnchorId: string | null;
  onActivate: (anchor: ReportAnchor) => void;
}) {
  const selected = paragraph.anchors.find((anchor) => anchor.id === selectedAnchorId) ?? null;
  const selectedAnchorTarget = selected ? anchorTarget(selected, side) : null;
  const selectedTarget = selectedAnchorTarget && selectedAnchorTarget.start !== null && selectedAnchorTarget.end !== null
    ? selectedAnchorTarget
    : null;
  const inlineEvidence = paragraph.anchors.filter((anchor): anchor is EvidenceAnchor => {
    const target = anchorTarget(anchor, side);
    return anchor.kind === 'evidence' && typeof target?.start === 'number' && typeof target.end === 'number';
  });
  const aggregatedInline = inlineEvidence.length > EVIDENCE_INLINE_LIMIT;
  const inlineMarkers = aggregatedInline ? [] : inlineEvidence;
  const paragraphAnchors = paragraph.anchors.filter((anchor) => !inlineEvidence.some((inline) => inline.id === anchor.id));
  const boundaries = Array.from(new Set([
    0,
    paragraph.text.length,
    ...inlineEvidence.map((anchor) => anchorTarget(anchor, side)!.end!),
    ...(selectedTarget ? [selectedTarget.start!, selectedTarget.end!] : []),
  ])).sort((first, second) => first - second);
  return (
    <>
      {boundaries.slice(0, -1).map((start, index) => {
        const end = boundaries[index + 1];
        const text = paragraph.text.slice(start, end);
        const inHighlight = Boolean(selectedTarget && start >= selectedTarget.start! && end <= selectedTarget.end!);
        const firstHighlight = inHighlight && start === selectedTarget!.start;
        const markers = inlineMarkers.filter((anchor) => anchorTarget(anchor, side)!.end === end);
        const highlightAttribute = firstHighlight
          ? side === 'source' ? { 'data-source-anchor': selected!.id } : { 'data-origin-anchor': selected!.id }
          : {};
        return (
          <Fragment key={`${start}-${end}`}>
            {text ? (
              inHighlight ? (
                <mark
                  className="report-workspace__exact-highlight"
                  {...highlightAttribute}
                  tabIndex={firstHighlight ? -1 : undefined}
                >{text}</mark>
              ) : text
            ) : null}
            {markers.map((anchor) => (
              <AnchorMarker key={anchor.id} anchor={anchor} side={side} selected={selectedAnchorId === anchor.id} onActivate={onActivate} />
            ))}
          </Fragment>
        );
      })}
      {aggregatedInline ? (
        <span
          className="report-workspace__marker-summary"
          aria-label={`本段 ${inlineEvidence.length} 条批注聚合到段尾`}
        >
          {inlineEvidence.map((anchor) => {
            const evidence = side === 'source' ? anchor.criterion.sourceEvidence : anchor.criterion.essayEvidence;
            const target = anchorTarget(anchor, side);
            return (
              <span
                className="report-workspace__marker-summary-item"
                key={anchor.id}
                data-marker-summary-anchor={anchor.id}
              >
                <AnchorMarker anchor={anchor} side={side} selected={selectedAnchorId === anchor.id} onActivate={onActivate} />
                <span className="report-workspace__marker-summary-detail">
                  <span className="report-workspace__marker-summary-meta">
                    {criterionTitles[anchor.criterion.criterion]} · {anchor.criterion.score} / {anchor.criterion.maxScore}{evidence && target ? ` · 第 ${target.paragraph} 段` : ''}
                  </span>
                  {evidence ? <span className="report-workspace__marker-summary-evidence">“{evidence.excerpt}”</span> : null}
                  <span className="report-workspace__marker-summary-reason">{anchor.criterion.reason}</span>
                </span>
              </span>
            );
          })}
        </span>
      ) : null}
      {paragraphAnchors.map((anchor) => (
        <AnchorMarker key={anchor.id} anchor={anchor} side={side} selected={selectedAnchorId === anchor.id} onActivate={onActivate} />
      ))}
    </>
  );
}

export function DocumentParagraphs({ paragraphs, side, selectedAnchorId, onActivate }: {
  paragraphs: WorkspaceParagraph[];
  side: TextSide;
  selectedAnchorId: string | null;
  onActivate: (anchor: ReportAnchor) => void;
}) {
  return (
    <div className={side === 'source' ? 'report-workspace__source-body' : 'report-workspace__essay-body'}>
      {paragraphs.map((paragraph) => {
        const selected = paragraph.anchors.some((anchor) => anchor.id === selectedAnchorId);
        const selectedAnchor = paragraph.anchors.find((anchor) => anchor.id === selectedAnchorId);
        const paragraphFallback = selectedAnchor ? anchorTarget(selectedAnchor, side)?.start === null : false;
        const paragraphAttribute = side === 'source'
          ? { 'data-source-paragraph': paragraph.number }
          : { 'data-origin-paragraph': paragraph.number };
        const fallbackAttribute = paragraphFallback
          ? side === 'source' ? { 'data-source-anchor': selectedAnchor!.id } : { 'data-origin-anchor': selectedAnchor!.id }
          : {};
        return (
          <p
            className="report-workspace__paragraph-text"
            key={paragraph.number}
            {...paragraphAttribute}
            {...fallbackAttribute}
            data-selected={selected}
            tabIndex={paragraphFallback ? -1 : undefined}
          >
            <ParagraphContent paragraph={paragraph} side={side} selectedAnchorId={selectedAnchorId} onActivate={onActivate} />
          </p>
        );
      })}
    </div>
  );
}

export function EssayPanel({ report, model, selectedAnchorId, onAnchorActivate }: {
  report: GradingReport;
  model: WorkspaceResponse;
  selectedAnchorId: string | null;
  onAnchorActivate: (anchor: ReportAnchor) => void;
}) {
  const responseIndex = model.response.responseIndex;
  const hasContent = model.paragraphs.length > 0;

  return (
    <aside className="report-workspace__essay-panel" data-mobile-panel="essay" aria-labelledby="essay-panel-heading">
      <header className="report-workspace__panel-header">
        <h2 id="essay-panel-heading">学生稿</h2>
      </header>
      <div className="report-workspace__essay-scroll" key={responseIndex}>
        {!hasContent ? (
          <div className="report-workspace__empty" role="status">
            <h3>{report.assessmentType === 'paper1' ? '学生稿暂不可用' : '原文暂不可用'}</h3>
            <p>这份旧报告没有可标准化的作文输入，评分与修改建议仍可完整查看。</p>
          </div>
        ) : (
          <DocumentParagraphs paragraphs={model.paragraphs} side="essay" selectedAnchorId={selectedAnchorId} onActivate={onAnchorActivate} />
        )}
      </div>
      <span className="visually-hidden" aria-live="polite">{report.responses.length > 1 ? `当前显示应答 ${responseIndex + 1} 的学生稿` : ''}</span>
    </aside>
  );
}
