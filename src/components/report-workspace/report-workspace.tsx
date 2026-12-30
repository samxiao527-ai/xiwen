'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildWorkspaceResponse } from '@/lib/grading/report-workspace';
import { Button } from '@/components/ui/button';
import { MaterialLink } from '@/components/material-attachment';
import { RevisionHistory } from '@/components/revision-history';
import type { LongitudinalReportViewProps } from '@/components/longitudinal-report-view';
import type { GradingInput } from '@/lib/grading/schema';
import { AnnotatedEssay } from './essay-panel';
import { SourcePanel } from './source-panel';
import { AnnotationPanel } from './annotation-panel';
import { ReportDetailSection } from './report-detail-section';
import { ReportPrintContent } from './report-print-content';
import { ReflectionPanel, type ReportReflectionTurn } from './reflection-panel';
import { contentFilesOf } from '@/lib/grading/source-pages';

export function ReportWorkspace({ report, reportId, title, history, revisionId, comparison = null, sample = false, gradingInput, reflectionTurns }: LongitudinalReportViewProps & { gradingInput: GradingInput | null; reflectionTurns: ReportReflectionTurn[] }) {
  const [activeResponse, setActiveResponse] = useState(0);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const isPaper1 = report.assessmentType === 'paper1';
  const hasResponseSwitch = isPaper1 && report.level === 'HL' && report.responses.length > 1;

  const model = useMemo(
    () => buildWorkspaceResponse(report, gradingInput, activeResponse),
    [report, gradingInput, activeResponse],
  );
  const activePaper1Response = gradingInput?.assessmentType === 'paper1'
    ? gradingInput.responses[activeResponse] ?? null
    : null;
  const paper2QuestionFile = gradingInput?.assessmentType === 'paper2' ? gradingInput.questionFile : undefined;
  const activeContentFiles = contentFilesOf(
    gradingInput?.assessmentType === 'paper1'
      ? activePaper1Response
      : gradingInput?.assessmentType === 'paper2'
        ? gradingInput
        : null,
  );
  const reflectionAvailable = gradingInput?.assessmentType === 'paper1'
    && Boolean(gradingInput.responses[activeResponse]);
  const selectedAnnotation = selectedAnnotationId
    ? model.annotations.find((annotation) => annotation.id === selectedAnnotationId) ?? null
    : null;
  const selectedIndex = selectedAnnotation ? model.annotations.findIndex((annotation) => annotation.id === selectedAnnotation.id) : -1;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelector<HTMLElement>('.report-workspace__source-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
    root.querySelector<HTMLElement>('.report-workspace__essay-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeResponse]);

  useEffect(() => {
    if (!selectedAnnotationId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      const id = selectedAnnotationId;
      setSelectedAnnotationId(null);
      window.requestAnimationFrame(() => {
        rootRef.current?.querySelector<HTMLElement>(`[data-annotation-marker="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedAnnotationId]);

  function changeResponse(responseIndex: number) {
    setActiveResponse(responseIndex);
    setSelectedAnnotationId(null);
  }

  function focusMarker(id: string) {
    const markers = rootRef.current?.querySelectorAll<HTMLElement>(`[data-annotation-marker="${CSS.escape(id)}"]`);
    markers?.[0]?.focus({ preventScroll: true });
  }

  function selectAnnotation(id: string) {
    setSelectedAnnotationId(id);
  }

  function selectSibling(delta: number) {
    if (selectedIndex < 0) return;
    const next = model.annotations[selectedIndex + delta];
    if (!next) return;
    setSelectedAnnotationId(next.id);
    window.requestAnimationFrame(() => {
      const marker = rootRef.current?.querySelector<HTMLElement>(`[data-annotation-marker="${CSS.escape(next.id)}"]`);
      marker?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  function closeAnnotation() {
    if (!selectedAnnotationId) return;
    const id = selectedAnnotationId;
    setSelectedAnnotationId(null);
    window.requestAnimationFrame(() => focusMarker(id));
  }

  return (
    <div
      className="report-workspace"
      ref={rootRef}
      data-assessment={report.assessmentType}
    >
      <div className="report-workspace__screen">
        <header className="report-workspace__header">
          <div>
            <p className="eyebrow">{report.assessmentType === 'paper1' ? 'Paper 1 文本分析' : 'Paper 2 比较论文'} · {report.level} · 2021 版评分细则 · AI 非官方评估</p>
            <h1>{title}</h1>
          </div>
          <div className="report-workspace__actions report-actions">
            {sample ? (
              <Link className="button button-primary" href="/login">登录后继续使用</Link>
            ) : <Link className="button button-secondary" href={`/chat?report=${reportId}`}>针对此报告提问</Link>}
            <Button variant="secondary" onClick={() => window.print()}>导出 PDF</Button>
          </div>
        </header>
        {hasResponseSwitch ? (
          <div className="report-workspace__toolbar">
            <div className="report-workspace__response-switch" role="group" aria-label="切换应答">
              {report.responses.map((response) => (
                <button
                  type="button"
                  key={response.responseIndex}
                  aria-pressed={activeResponse === response.responseIndex}
                  onClick={() => changeResponse(response.responseIndex)}
                >应答 {response.responseIndex + 1}</button>
              ))}
            </div>
          </div>
        ) : null}
        {gradingInput ? (
          <section className="report-workspace__prompt" aria-label="作文题目">
            {gradingInput.assessmentType === 'paper1' ? (
              <>
                <h2>引导题</h2>
                <p>{activePaper1Response?.guidingQuestion}</p>
                {activePaper1Response?.guidingFile ? (
                  <MaterialLink material={activePaper1Response.guidingFile} label="引导题原件" />
                ) : null}
              </>
            ) : (
              <>
                <h2>所答题目</h2>
                <p>{gradingInput.question}</p>
                <p className="report-workspace__prompt-works">《{gradingInput.works[0]}》与《{gradingInput.works[1]}》</p>
                {paper2QuestionFile ? <MaterialLink material={paper2QuestionFile} label="所答题目原件" /> : null}
              </>
            )}
          </section>
        ) : null}
        {isPaper1 ? <SourcePanel report={report} input={gradingInput} model={model} /> : null}
        <div className={`report-workspace__reader${selectedAnnotation ? ' report-workspace__reader--has-detail' : ''}`}>
          <AnnotatedEssay
            report={report}
            model={model}
            materials={activeContentFiles}
            selectedAnnotationId={selectedAnnotationId}
            onAnnotationSelect={selectAnnotation}
          />
          {selectedAnnotation ? (
            <AnnotationPanel
              annotation={selectedAnnotation}
              model={model}
              onClose={closeAnnotation}
              onSelectPrevious={() => selectSibling(-1)}
              onSelectNext={() => selectSibling(1)}
              hasPrevious={selectedIndex > 0}
              hasNext={selectedIndex >= 0 && selectedIndex < model.annotations.length - 1}
            />
          ) : null}
        </div>
        <ReportDetailSection report={report} model={model} revisionId={revisionId} sample={sample} />
        {!sample && isPaper1 ? (
          <ReflectionPanel
            key={reportId}
            reportId={reportId}
            responseIndex={activeResponse}
            anchor={null}
            available={reflectionAvailable}
            initialTurns={reflectionTurns}
          />
        ) : null}
        {sample ? null : <RevisionHistory reportId={reportId} totalScore={report.totalScore} history={history} previousReportId={comparison?.previousReportId} />}
      </div>
      <ReportPrintContent report={report} input={gradingInput} title={title} />
    </div>
  );
}
