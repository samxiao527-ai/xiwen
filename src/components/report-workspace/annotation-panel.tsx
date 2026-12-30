'use client';

import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { criterionTitles } from '@/lib/grading/criteria';
import type { WorkspaceAnnotation, WorkspaceResponse } from '@/lib/grading/report-workspace';

export function AnnotationPanel({ annotation, model, onClose, onSelectPrevious, onSelectNext, hasPrevious, hasNext }: {
  annotation: WorkspaceAnnotation;
  model: WorkspaceResponse;
  onClose: () => void;
  onSelectPrevious: () => void;
  onSelectNext: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
}) {
  const kindLabel = annotation.kind === 'strength' ? '亮点' : '待提升';
  const criterion = annotation.criterion
    ? model.response.criteria.find((item) => item.criterion === annotation.criterion)
    : undefined;
  const paragraph = model.paragraphs[annotation.target.paragraph - 1];
  const excerpt = paragraph && annotation.target.start !== null && annotation.target.end !== null
    ? paragraph.text.slice(annotation.target.start, annotation.target.end)
    : '';

  return (
    <>
      <button
        type="button"
        className="report-workspace__annotation-backdrop"
        aria-label="关闭批注详情"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside
        className={`report-workspace__annotation-panel report-workspace__annotation-panel--${annotation.kind}`}
        aria-labelledby="annotation-panel-heading"
        aria-live="polite"
      >
        <header className="report-workspace__annotation-head">
          <div className="report-workspace__annotation-meta">
            <span className={`report-workspace__annotation-kind report-workspace__annotation-kind--${annotation.kind}`}>{kindLabel}</span>
            <span className="report-workspace__annotation-counter">批注 {annotation.displayIndex + 1} / {model.annotations.length}</span>
          </div>
          <button type="button" className="report-workspace__annotation-close" aria-label="关闭批注" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="report-workspace__annotation-body">
          <h3 id="annotation-panel-heading">{annotation.title}</h3>
          {criterion ? (
            <p className="report-workspace__annotation-criterion">
              评分标准 {criterion.criterion} · {criterionTitles[criterion.criterion]} · {criterion.score} / {criterion.maxScore}
            </p>
          ) : null}
          {excerpt ? <blockquote className="report-workspace__annotation-quote">“{excerpt}”</blockquote> : null}
          <section className="report-workspace__annotation-section">
            <h4>{annotation.kind === 'strength' ? '好在哪' : '问题在哪'}</h4>
            <p>{annotation.comment}</p>
          </section>
          {annotation.action ? (
            <section className="report-workspace__annotation-section report-workspace__annotation-section--action">
              <h4>{annotation.kind === 'strength' ? '如何保持' : '怎么改'}</h4>
              <p>{annotation.action}</p>
            </section>
          ) : null}
        </div>
        <footer className="report-workspace__annotation-nav">
          <button type="button" onClick={onSelectPrevious} disabled={!hasPrevious}>
            <ChevronLeft size={16} aria-hidden="true" />上一条
          </button>
          <button type="button" onClick={onSelectNext} disabled={!hasNext}>
            下一条<ChevronRight size={16} aria-hidden="true" />
          </button>
        </footer>
      </aside>
    </>
  );
}
