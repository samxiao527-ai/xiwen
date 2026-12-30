'use client';

import { Fragment } from 'react';
import type { GradingReport } from '@/lib/grading/schema';
import type { WorkspaceAnnotation, WorkspaceParagraph, WorkspaceResponse } from '@/lib/grading/report-workspace';
import { MaterialOriginal } from '@/components/material-attachment';
import type { MaterialRef } from '@/lib/grading/materials';

/** 被分析原文只做纯文本阅读，不叠加批注或定位标记。 */
export function DocumentParagraphs({ paragraphs, variant }: {
  paragraphs: WorkspaceParagraph[];
  variant: 'source' | 'essay';
}) {
  return (
    <div className={variant === 'source' ? 'report-workspace__source-body' : 'report-workspace__essay-body'}>
      {paragraphs.map((paragraph) => (
        <p className="report-workspace__paragraph-text" key={paragraph.number}>{paragraph.text}</p>
      ))}
    </div>
  );
}

function markerLabel(annotation: WorkspaceAnnotation) {
  return `${annotation.kind === 'strength' ? '亮点' : '待提升'}批注 ${annotation.displayIndex + 1}：${annotation.title}`;
}

function AnnotatedParagraph({ paragraph, annotations, selectedAnnotationId, onSelect }: {
  paragraph: WorkspaceParagraph;
  annotations: WorkspaceAnnotation[];
  selectedAnnotationId: string | null;
  onSelect: (id: string) => void;
}) {
  const anchored = annotations
    .filter((annotation) => annotation.target.start !== null && annotation.target.end !== null)
    .sort((first, second) => (
      (first.target.start ?? 0) - (second.target.start ?? 0)
      || (second.target.end ?? 0) - (first.target.end ?? 0)
      || first.displayIndex - second.displayIndex
    ));
  if (!anchored.length) return <p className="report-workspace__paragraph-text">{paragraph.text}</p>;

  const boundaries = Array.from(new Set([
    0,
    paragraph.text.length,
    ...anchored.flatMap((annotation) => [annotation.target.start!, annotation.target.end!]),
  ])).sort((first, second) => first - second);

  return (
    <p className="report-workspace__paragraph-text" data-paragraph-number={paragraph.number}>
      {boundaries.slice(0, -1).map((start, index) => {
        const end = boundaries[index + 1];
        const text = paragraph.text.slice(start, end);
        const covering = anchored.filter((annotation) => annotation.target.start! <= start && annotation.target.end! >= end);
        const primary = covering.find((annotation) => annotation.id === selectedAnnotationId) ?? covering[0] ?? null;
        const ending = anchored.filter((annotation) => annotation.target.end === end);
        return (
          <Fragment key={`${start}-${end}`}>
            {text ? (
              primary ? (
                <mark
                  className={`report-workspace__annotation-highlight report-workspace__annotation-highlight--${primary.kind}${primary.id === selectedAnnotationId ? ' is-selected' : ''}`}
                  data-annotation-id={primary.id}
                  onClick={() => onSelect(primary.id)}
                >{text}</mark>
              ) : text
            ) : null}
            {ending.map((annotation) => {
              const selected = annotation.id === selectedAnnotationId;
              return (
                <button
                  key={annotation.id}
                  type="button"
                  className={`report-workspace__annotation-marker report-workspace__annotation-marker--${annotation.kind}${selected ? ' is-selected' : ''}`}
                  data-annotation-marker={annotation.id}
                  aria-label={markerLabel(annotation)}
                  aria-pressed={selected}
                  onClick={() => onSelect(annotation.id)}
                >{annotation.displayIndex + 1}</button>
              );
            })}
          </Fragment>
        );
      })}
    </p>
  );
}

export function AnnotatedEssay({ report, model, material, materials, selectedAnnotationId, onAnnotationSelect }: {
  report: GradingReport;
  model: WorkspaceResponse;
  material?: MaterialRef | null;
  materials?: MaterialRef[];
  selectedAnnotationId: string | null;
  onAnnotationSelect: (id: string) => void;
}) {
  const responseIndex = model.response.responseIndex;
  const hasContent = model.paragraphs.length > 0;
  const contentFiles = materials?.length ? materials : material ? [material] : [];
  const contentFileHeading = report.assessmentType === 'paper1' ? '学生稿原件' : '作文正文原件';
  const annotations = model.annotations;
  const strengthCount = annotations.filter((annotation) => annotation.kind === 'strength').length;
  const issueCount = annotations.filter((annotation) => annotation.kind === 'issue').length;
  const byParagraph = new Map<number, WorkspaceAnnotation[]>();
  for (const annotation of annotations) {
    const list = byParagraph.get(annotation.target.paragraph) ?? [];
    list.push(annotation);
    byParagraph.set(annotation.target.paragraph, list);
  }

  return (
    <article className="report-workspace__essay-card" aria-labelledby="essay-panel-heading">
      <header className="report-workspace__essay-header">
        <h2 id="essay-panel-heading">学生稿</h2>
        {hasContent && annotations.length ? (
          <div className="report-workspace__annotation-legend" aria-label="批注图例">
            <span className="report-workspace__legend-item report-workspace__legend-item--strength"><i aria-hidden="true" />亮点 {strengthCount}</span>
            <span className="report-workspace__legend-item report-workspace__legend-item--issue"><i aria-hidden="true" />待提升 {issueCount}</span>
          </div>
        ) : null}
      </header>
      <div className="report-workspace__essay-scroll" key={responseIndex}>
        {contentFiles.length ? (
          <div className="report-workspace__essay-files">
            {contentFiles.map((file, index) => (
              <MaterialOriginal
                key={file.id}
                material={file}
                heading={contentFiles.length > 1 ? `${contentFileHeading} ${index + 1}` : contentFileHeading}
              />
            ))}
          </div>
        ) : null}
        {hasContent ? (
          <div className="report-workspace__essay-body">
            {model.paragraphs.map((paragraph) => (
              <AnnotatedParagraph
                key={paragraph.number}
                paragraph={paragraph}
                annotations={byParagraph.get(paragraph.number) ?? []}
                selectedAnnotationId={selectedAnnotationId}
                onSelect={onAnnotationSelect}
              />
            ))}
          </div>
        ) : contentFiles.length ? null : (
          <div className="report-workspace__empty" role="status">
            <h3>{report.assessmentType === 'paper1' ? '学生稿暂不可用' : '原文暂不可用'}</h3>
            <p>这份旧报告没有可标准化的作文输入，评分与修改建议仍可完整查看。</p>
          </div>
        )}
      </div>
      <span className="visually-hidden" aria-live="polite">{report.responses.length > 1 ? `当前显示应答 ${responseIndex + 1} 的学生稿` : ''}</span>
    </article>
  );
}
