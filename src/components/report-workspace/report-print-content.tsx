import { Fragment } from 'react';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { splitEssayParagraphs } from '@/lib/grading/evidence';
import { isImageMaterial } from '@/lib/grading/materials';
import { buildWorkspaceResponse, getResponseContent } from '@/lib/grading/report-workspace';
import { criterionTitles } from '@/lib/grading/criteria';
import { citationLabel } from '@/lib/knowledge/citations';

export function ReportPrintContent({ report, input, title }: {
  report: GradingReport;
  input: GradingInput | null;
  title: string;
}) {
  const multipleResponses = report.responses.length > 1;
  const paper1 = report.assessmentType === 'paper1';
  return (
    <div className="report-workspace__print">
      <header className="report-print__header">
        <p>{paper1 ? 'Paper 1 文本分析' : 'Paper 2 比较论文'} · {report.level} · 2021 版评分细则 · AI 非官方评估</p>
        <h1>{title}</h1>
        <p>整篇报告总分：{report.totalScore} / {report.maxScore}</p>
      </header>

      {report.responses.map((response) => {
        const responseIndex = response.responseIndex;
        const content = getResponseContent(input, responseIndex);
        const paragraphs = splitEssayParagraphs(content ?? '');
        const paper1Response = input?.assessmentType === 'paper1' ? input.responses[responseIndex] : null;
        const sourceParagraphs = splitEssayParagraphs(paper1Response?.sourceText ?? '');
        const sourceImage = isImageMaterial(paper1Response?.sourceFile) ? paper1Response?.sourceFile : null;
        const contentFile = input?.assessmentType === 'paper1' ? paper1Response?.contentFile : input?.contentFile;
        const essayImage = isImageMaterial(contentFile) ? contentFile : null;
        return (
          <Fragment key={`documents-${responseIndex}`}>
            {paper1 ? (
              <section className="report-print__source" aria-labelledby={`print-source-${responseIndex}`}>
                <h2 id={`print-source-${responseIndex}`}>{multipleResponses ? `应答 ${responseIndex + 1} · ` : ''}被分析原文</h2>
                {sourceParagraphs.length ? sourceParagraphs.map((paragraph, index) => (
                  <p className="report-print__source-paragraph" key={index}>{paragraph}</p>
                )) : sourceImage ? <p>被分析原文原件：{sourceImage.name}</p> : <p>被分析原文暂不可用</p>}
              </section>
            ) : null}
            <section className="report-print__essay" aria-labelledby={`print-essay-${responseIndex}`}>
              <h2 id={`print-essay-${responseIndex}`}>{multipleResponses ? `应答 ${responseIndex + 1} · ` : ''}学生稿</h2>
              {paper1Response ? (
                <div className="report-print__context">
                  <h3>引导题</h3>
                  <p>{paper1Response.guidingQuestion}</p>
                </div>
              ) : null}
              {input?.assessmentType === 'paper2' ? (
                <div className="report-print__context">
                  <h3>所答题目</h3>
                  <p>{input.question}</p>
                  <p>《{input.works[0]}》与《{input.works[1]}》</p>
                </div>
              ) : null}
              {paragraphs.length ? paragraphs.map((paragraph, index) => (
                <p className="report-print__paragraph" key={index}>{paragraph}</p>
              )) : essayImage ? <p>学生稿原件：{essayImage.name}</p> : <p>学生稿暂不可用</p>}
            </section>
          </Fragment>
        );
      })}

      <section className="report-print__overall" aria-labelledby="print-overall-heading">
        <h2 id="print-overall-heading">总评</h2>
        <p>整篇报告总分：<strong>{report.totalScore} / {report.maxScore}</strong></p>
      </section>

      {report.responses.map((response) => {
        const model = buildWorkspaceResponse(report, input, response.responseIndex);
        return (
          <section className="report-print__response" key={`feedback-${response.responseIndex}`} aria-labelledby={`print-response-${response.responseIndex}`}>
            <h2 id={`print-response-${response.responseIndex}`}>{multipleResponses ? `应答 ${response.responseIndex + 1} · ` : ''}批改反馈</h2>
            <p>{multipleResponses ? `当前应答 ${response.responseIndex + 1}：` : ''}{response.score} / {response.maxScore}</p>
            <section className="report-print__coach">
              <h3>教练先说问题</h3>
              <p>{model.suggestions[0]?.suggestion.problem ?? '当前应答没有需要优先指出的结构性问题。'}</p>
              <p>下次注意：{report.nextTime}</p>
            </section>
            <div className="report-print__criteria">
              {response.criteria.map((criterion) => (
                <article className="report-print__criterion" key={criterion.criterion}>
                  <h3>标准 {criterion.criterion} · {criterionTitles[criterion.criterion]} · {criterion.score} / {criterion.maxScore}</h3>
                  <p>{criterion.reason}</p>
                  {paper1 ? (
                    criterion.sourceEvidence ? (
                      <p className="report-print__evidence">被分析原文引证 · 第 {criterion.sourceEvidence.paragraph} 段：“{criterion.sourceEvidence.excerpt}”</p>
                    ) : <p className="report-print__evidence">被分析原文引证：旧报告未保存原文引证。</p>
                  ) : null}
                  <p className="report-print__evidence">学生稿引证 · 第 {criterion.essayEvidence.paragraph} 段：“{criterion.essayEvidence.excerpt}”</p>
                  {criterion.strengths.length ? <p>亮点：{criterion.strengths.join('；')}</p> : null}
                  <div className="citation-links">
                    {criterion.citations.map((item) => (
                      <button type="button" tabIndex={-1} key={item.chunkId}>{citationLabel(item)}</button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
            <section className="report-print__suggestions">
              <h3>修改建议</h3>
              {model.suggestions.length ? (
                <ol>
                  {model.suggestions.map((anchor) => (
                    <li className="report-print__suggestion" key={anchor.id}>
                      <h4>{multipleResponses ? `应答 ${response.responseIndex + 1} · ` : ''}学生稿第 {anchor.suggestion.paragraph} 段 · {anchor.suggestion.problem}</h4>
                      {paper1 ? (
                        anchor.suggestion.sourceEvidence ? (
                          <p className="report-print__evidence">被分析原文引证 · 第 {anchor.suggestion.sourceEvidence.paragraph} 段：“{anchor.suggestion.sourceEvidence.excerpt}”</p>
                        ) : <p className="report-print__evidence">被分析原文引证：旧报告未保存原文引证。</p>
                      ) : null}
                      {anchor.suggestion.essayEvidence ? (
                        <p className="report-print__evidence">学生稿引证 · 第 {anchor.suggestion.essayEvidence.paragraph} 段：“{anchor.suggestion.essayEvidence.excerpt}”</p>
                      ) : model.paragraphs[anchor.suggestion.paragraph - 1] ? (
                        <p>对应学生稿：{model.paragraphs[anchor.suggestion.paragraph - 1].text}</p>
                      ) : <p>对应段落学生稿暂不可用。</p>}
                      <p>具体改法：{anchor.suggestion.action}</p>
                    </li>
                  ))}
                </ol>
              ) : <p>当前应答暂无修改建议。</p>}
            </section>
          </section>
        );
      })}
    </div>
  );
}
