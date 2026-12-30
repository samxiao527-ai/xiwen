'use client';

import { ChevronDown } from 'lucide-react';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import type { WorkspaceResponse } from '@/lib/grading/report-workspace';
import { MaterialOriginal } from '@/components/material-attachment';
import { DocumentParagraphs } from './essay-panel';
import { sourceFilesOf } from '@/lib/grading/source-pages';

/**
 * 被分析原文常为图片，默认收起，把首屏让给报告本身。
 * 展开后只读展示原件与原文，不再提供定位、引证或高亮。
 */
export function SourcePanel({ report, input, model }: {
  report: GradingReport;
  input: GradingInput | null;
  model: WorkspaceResponse;
}) {
  const responseIndex = model.response.responseIndex;
  const hasContent = model.sourceParagraphs.length > 0;
  const paper1Response = input?.assessmentType === 'paper1' ? input.responses[responseIndex] : null;
  const sourceFiles = paper1Response ? sourceFilesOf(paper1Response) : [];

  return (
    <details className="report-workspace__source-panel" data-mobile-panel="source">
      <summary className="report-workspace__source-summary">
        <span className="report-workspace__source-title" id="source-panel-heading">被分析原文</span>
        <span className="report-workspace__source-toggle">
          <span className="report-workspace__source-toggle--closed">展开</span>
          <span className="report-workspace__source-toggle--open">收起</span>
          <ChevronDown size={18} aria-hidden="true" />
        </span>
      </summary>
      <div className="report-workspace__source-scroll" key={responseIndex}>
        {sourceFiles.length > 0 ? (
          <div className="report-workspace__source-files">
            {sourceFiles.map((file, index) => (
              <MaterialOriginal
                key={file.id}
                material={file}
                heading={sourceFiles.length > 1 ? `被分析原文原件 ${index + 1}` : '被分析原文原件'}
              />
            ))}
          </div>
        ) : null}
        {hasContent ? (
          <DocumentParagraphs paragraphs={model.sourceParagraphs} variant="source" />
        ) : sourceFiles.length > 0 ? null : (
          <div className="report-workspace__empty" role="status">
            <h3>被分析原文暂不可用</h3>
            <p>这份旧报告没有可标准化的原文输入，已有评分与修改建议仍可完整查看。</p>
          </div>
        )}
      </div>
      <span className="visually-hidden" aria-live="polite">{report.responses.length > 1 ? `当前显示应答 ${responseIndex + 1} 的被分析原文` : ''}</span>
    </details>
  );
}
