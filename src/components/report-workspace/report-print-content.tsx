import { Fragment } from 'react';
import type { GradingInput, GradingReport } from '@/lib/grading/schema';
import { splitEssayParagraphs } from '@/lib/grading/evidence';
import { buildWorkspaceResponse, getResponseContent } from '@/lib/grading/report-workspace';
import { criterionTitles } from '@/lib/grading/criteria';
import { contentFilesOf, sourceFilesOf } from '@/lib/grading/source-pages';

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
        const sourceFiles = paper1Response ? sourceFilesOf(paper1Response) : [];
        const contentFiles = contentFilesOf(
          input?.assessmentType === 'paper1' ? paper1Response : input?.assessmentType === 'paper2' ? input : null,
        );
        return (
          <Fragment key={`documents-${responseIndex}`}>
            {paper1 ? (
              <section className="report-print__source" aria-labelledby={`print-source-${responseIndex}`}>
                <h2 id={`print-source-${responseIndex}`}>{multipleResponses ? `应答 ${responseIndex + 1} · ` : ''}被分析原文</h2>
                {sourceParagraphs.length ? (
                  <>
                    {sourceFiles.length ? <p className="report-print__source-files">原件：{sourceFiles.map((file) => file.name).join('、')}</p> : null}
                    {sourceParagraphs.map((paragraph, index) => (
                      <p className="report-print__source-paragraph" key={index}>{paragraph}</p>
                    ))}
                  </>
                ) : sourceFiles.length ? <p>被分析原文原件：{sourceFiles.map((file) => file.name).join('、')}</p> : <p>被分析原文暂不可用</p>}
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
              {paragraphs.length ? (
                <>
                  {contentFiles.length ? <p className="report-print__essay-files">学生稿原件：{contentFiles.map((file) => file.name).join('、')}</p> : null}
                  {paragraphs.map((paragraph, index) => (
                    <p className="report-print__paragraph" key={index}>{paragraph}</p>
                  ))}
                </>
              ) : contentFiles.length ? <p>学生稿原件：{contentFiles.map((file) => file.name).join('、')}</p> : <p>学生稿暂不可用</p>}
            </section>
          </Fragment>
        );
      })}

      <section className="report-print__overall" aria-labelledby="print-overall-heading">
        <h2 id="print-overall-heading">总评</h2>
        <p>整篇报告总分：<strong>{report.totalScore} / {report.maxScore}</strong></p>
        {report.overallEvaluation ? <p className="report-print__overall-evaluation">{report.overallEvaluation}</p> : null}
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
              {response.criteria.map((criterion) => {
                const improvement = criterion.improvement
                  ?? model.suggestions.find((anchor) => anchor.suggestion.paragraph === criterion.essayEvidence.paragraph)?.suggestion.action;
                return (
                  <article className="report-print__criterion" key={criterion.criterion}>
                    <h3>标准 {criterion.criterion} · {criterionTitles[criterion.criterion]} · {criterion.score} / {criterion.maxScore}</h3>
                    <p>{criterion.reason}</p>
                    {criterion.strengths.length ? <p>亮点：{criterion.strengths.join('；')}</p> : null}
                    {improvement ? <p>提升方向：{improvement}</p> : null}
                  </article>
                );
              })}
            </div>
            {model.annotations.length ? (
              <section className="report-print__annotations">
                <h3>逐句批注</h3>
                <ol>
                  {model.annotations.map((annotation) => {
                    const paragraph = model.paragraphs[annotation.target.paragraph - 1];
                    const excerpt = paragraph && annotation.target.start !== null && annotation.target.end !== null
                      ? paragraph.text.slice(annotation.target.start, annotation.target.end)
                      : '';
                    return (
                      <li className="report-print__annotation" key={annotation.id}>
                        <h4>第 {annotation.target.paragraph} 段 · {annotation.kind === 'strength' ? '亮点' : '待提升'} · {annotation.title}</h4>
                        {excerpt ? <p className="report-print__annotation-quote">“{excerpt}”</p> : null}
                        <p>{annotation.comment}</p>
                        {annotation.action ? <p>{annotation.kind === 'strength' ? annotation.action : `怎么改：${annotation.action}`}</p> : null}
                      </li>
                    );
                  })}
                </ol>
              </section>
            ) : null}
            <section className="report-print__suggestions">
              <h3>修改建议</h3>
              {model.suggestions.length ? (
                <ol>
                  {model.suggestions.map((anchor) => (
                    <li className="report-print__suggestion" key={anchor.id}>
                      <h4>{multipleResponses ? `应答 ${response.responseIndex + 1} · ` : ''}学生稿第 {anchor.suggestion.paragraph} 段 · {anchor.suggestion.problem}</h4>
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
