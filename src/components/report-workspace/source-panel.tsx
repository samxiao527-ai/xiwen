'use client';

import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import type { ReportAnchor, WorkspaceResponse } from '@/lib/grading/report-workspace';
import { MaterialOriginal } from '@/components/material-attachment';
import { DocumentParagraphs } from './essay-panel';

export function SourcePanel({ report, input, model, selectedAnchorId, onAnchorActivate }: {
  report: GradingReport;
  input: GradingInput | null;
  model: WorkspaceResponse;
  selectedAnchorId: string | null;
  onAnchorActivate: (anchor: ReportAnchor) => void;
}) {
  const responseIndex = model.response.responseIndex;
  const hasContent = model.sourceParagraphs.length > 0;
  const paper1Response = input?.assessmentType === 'paper1' ? input.responses[responseIndex] : null;

  return (
    <aside className="report-workspace__source-panel" data-mobile-panel="source" aria-labelledby="source-panel-heading">
      <header className="report-workspace__panel-header">
        <h2 id="source-panel-heading">被分析原文</h2>
      </header>
      <div className="report-workspace__source-scroll" key={responseIndex}>
        {paper1Response?.sourceFile ? (
          <MaterialOriginal material={paper1Response.sourceFile} heading="被分析原文原件" />
        ) : null}
        {hasContent ? (
          <DocumentParagraphs
            paragraphs={model.sourceParagraphs}
            side="source"
            selectedAnchorId={selectedAnchorId}
            onActivate={onAnchorActivate}
          />
        ) : paper1Response?.sourceFile ? null : (
          <div className="report-workspace__empty" role="status">
            <h3>被分析原文暂不可用</h3>
            <p>这份旧报告没有可标准化的原文输入，已有评分与修改建议仍可完整查看。</p>
          </div>
        )}
        {paper1Response ? (
          <section className="report-workspace__source-note" aria-label="被分析原文说明">
            <p>引证仅定位到当前应答对应的被分析原文。</p>
          </section>
        ) : null}
      </div>
      <span className="visually-hidden" aria-live="polite">{report.responses.length > 1 ? `当前显示应答 ${responseIndex + 1} 的被分析原文` : ''}</span>
    </aside>
  );
}
