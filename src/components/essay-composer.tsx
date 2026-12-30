'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AssessmentType, Level } from '@/lib/domain';
import type { GradingInput } from '@/lib/grading/schema';
import { isImageMaterial, type MaterialRef, type MaterialUploadResult } from '@/lib/grading/materials';
import { readReportHandoff } from '@/lib/report-handoff';
import {
  resetCancelledSubmissionKey,
  resolveSubmissionKey,
  type SubmissionKeyState,
} from '@/lib/grading/submission';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { Button } from '@/components/ui/button';
import { StatusMessage } from '@/components/ui/status-message';
import { InlineTextUpload } from '@/components/inline-text-upload';
import { MaterialUploadField } from '@/components/material-upload-field';
import { SubmissionProgress } from '@/components/submission-progress';
import { appendContentUpload, appendMaterials, appendSourceUpload, contentFilesOf } from '@/lib/grading/source-pages';
import { joinRecognizedTexts } from '@/lib/batch-upload';

type Paper1Response = {
  sourceText: string;
  guidingQuestion: string;
  content: string;
  sourceFile?: MaterialRef;
  sourceFiles?: MaterialRef[];
  guidingFile?: MaterialRef;
  contentFile?: MaterialRef;
  contentFiles?: MaterialRef[];
};
const emptyResponse = (): Paper1Response => ({ sourceText: '', guidingQuestion: '', content: '' });

export function shouldAcceptUploadedText(currentText: string, confirmReplacement: () => boolean): boolean {
  return currentText.length === 0 || confirmReplacement();
}

export function EssayComposer({
  currentUserId,
  initialInput,
  initialEssayId,
  canGenerateReport,
}: {
  currentUserId: string;
  initialInput?: GradingInput;
  initialEssayId?: string;
  canGenerateReport: boolean;
}) {
  const router = useRouter();
  const isRevision = Boolean(initialEssayId ?? initialInput?.essayId);
  const paper1 = initialInput?.assessmentType === 'paper1' ? initialInput.responses : null;
  const paper2 = initialInput?.assessmentType === 'paper2' ? initialInput : null;
  const [assessmentType, setAssessmentType] = useState<AssessmentType>(initialInput?.assessmentType ?? 'paper1');
  const [level, setLevel] = useState<Level>(initialInput?.level ?? 'SL');
  const [responses, setResponses] = useState<Paper1Response[]>(paper1 ?? [emptyResponse()]);
  const [question, setQuestion] = useState(paper2?.question ?? '');
  const [questionFile, setQuestionFile] = useState<MaterialRef | undefined>(paper2?.questionFile);
  const [works, setWorks] = useState<[string, string]>(paper2?.works ?? ['', '']);
  const [content, setContent] = useState(paper2?.content ?? '');
  const [contentFiles, setContentFiles] = useState<MaterialRef[]>(() => contentFilesOf(paper2));
  const [essayId, setEssayId] = useState(initialEssayId ?? initialInput?.essayId);
  const [phase, setPhase] = useState<'idle' | 'reading' | 'grading'>('idle');
  const [error, setError] = useState('');
  const [draftPhase, setDraftPhase] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [draftError, setDraftError] = useState('');
  const submissionKey = useRef<SubmissionKeyState | null>(null);
  const inFlight = useRef(false);
  const editVersion = useRef(0);
  const locked = phase !== 'idle';

  useEffect(() => {
    if (initialInput || initialEssayId) return;
    const draft = readReportHandoff(sessionStorage, currentUserId);
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 一次性同步外部会话存储中的报告草稿。
    setAssessmentType(draft.assessmentType);
    setLevel(draft.level);
    setEssayId(draft.essayId);
    if (draft.assessmentType === 'paper1') setResponses(draft.responses);
    else {
      setQuestion(draft.question);
      setQuestionFile(draft.questionFile);
      setWorks(draft.works);
      setContent(draft.content);
      setContentFiles(contentFilesOf(draft));
    }
  }, [currentUserId, initialEssayId, initialInput]);

  function clearStaleDraftSuccess() {
    editVersion.current += 1;
    setDraftPhase((current) => current === 'success' ? 'idle' : current);
  }

  function changeLevel(next: Level) {
    clearStaleDraftSuccess();
    setLevel(next);
    if (assessmentType === 'paper1' && next === 'HL') {
      setResponses((current) => [current[0], current[1] ?? emptyResponse()]);
    }
  }

  function changeAssessment(next: AssessmentType) {
    clearStaleDraftSuccess();
    setAssessmentType(next);
    if (next === 'paper1' && level === 'HL') setResponses((current) => [current[0], current[1] ?? emptyResponse()]);
  }

  function updateResponse(index: number, field: 'sourceText' | 'guidingQuestion' | 'content', value: string) {
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => responseIndex === index ? { ...response, [field]: value } : response));
  }

  function clearResponseContentFiles(index: number) {
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => (
      responseIndex === index ? { ...response, contentFile: undefined, contentFiles: undefined } : response
    )));
  }

  function applySourceMaterial(index: number, result: MaterialUploadResult): boolean {
    if (locked) return false;
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => {
      if (responseIndex !== index) return response;
      const next: Paper1Response = appendSourceUpload(response, result);
      if (result.guidingQuestionStatus === 'extracted' && result.guidingQuestion) {
        next.guidingQuestion = result.guidingQuestion;
      }
      return next;
    }));
    return true;
  }

  function applyGuidingMaterial(index: number, result: MaterialUploadResult): boolean {
    if (locked) return false;
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => {
      if (responseIndex !== index) return response;
      const guidingQuestion = result.guidingQuestionStatus === 'extracted' && result.guidingQuestion
        ? result.guidingQuestion
        : response.guidingQuestion;
      return { ...response, guidingQuestion, guidingFile: result.material };
    }));
    return true;
  }

  function applyQuestionMaterial(result: MaterialUploadResult): boolean {
    if (locked) return false;
    clearStaleDraftSuccess();
    if (result.guidingQuestionStatus === 'extracted' && result.guidingQuestion) setQuestion(result.guidingQuestion);
    setQuestionFile(result.material);
    return true;
  }

  function removeSourceMaterial(index: number) {
    if (locked) return;
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => (
      responseIndex === index ? { ...response, sourceFile: undefined, sourceFiles: undefined } : response
    )));
  }

  function removeGuidingMaterial(index: number) {
    if (locked) return;
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => (
      responseIndex === index ? { ...response, guidingFile: undefined } : response
    )));
  }

  function removeQuestionMaterial() {
    if (locked) return;
    clearStaleDraftSuccess();
    setQuestionFile(undefined);
  }

  function buildPayload(): GradingInput {
    const visibleResponses = level === 'SL' ? responses.slice(0, 1) : responses;
    return assessmentType === 'paper1'
      ? { course: 'language_literature', level, assessmentType, responses: visibleResponses.map((response) => ({
        ...response,
        sourceFile: response.sourceFile,
        guidingFile: response.guidingFile,
        contentFile: response.contentFile,
      })), essayId }
      : {
        course: 'language_literature', level, assessmentType, question, works, content, essayId, questionFile,
        contentFile: contentFiles[0],
        ...(contentFiles.length ? { contentFiles } : {}),
      };
  }

  async function saveDraft() {
    if (inFlight.current || locked) return;
    inFlight.current = true;
    const saveVersion = editVersion.current;
    setDraftPhase('saving');
    setDraftError('');
    setError('');
    try {
      const response = await fetch('/api/drafts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const result = await response.json().catch(() => ({})) as {
        essayId?: string;
        revisionId?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error ?? '暂时无法保存草稿，请稍后重试。');
      if (!result.essayId || !result.revisionId) throw new Error('保存结果不完整，请重试。');
      setEssayId(result.essayId);
      setDraftPhase(editVersion.current === saveVersion ? 'success' : 'idle');
    } catch (cause) {
      setDraftPhase('error');
      setDraftError(cause instanceof TypeError
        ? '暂时无法保存草稿，请检查网络后重试。'
        : cause instanceof Error && cause.message ? cause.message : '暂时无法保存草稿，请稍后重试。');
    } finally {
      inFlight.current = false;
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canGenerateReport || inFlight.current || locked) return;
    inFlight.current = true;
    setPhase('grading');
    setError('');
    setDraftPhase('idle');
    setDraftError('');
    const payload = buildPayload();
    try {
      submissionKey.current = resolveSubmissionKey(submissionKey.current, payload);
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, idempotencyKey: submissionKey.current.key }),
      });
      const result = await response.json() as {
        reportId?: string;
        error?: string;
        code?: string;
      };
      submissionKey.current = resetCancelledSubmissionKey(
        submissionKey.current,
        response.status,
        result.code,
      );
      if (!response.ok || !result.reportId) {
        // 保留后端状态码，让既有错误边界生成一致的用户提示。
        const submitError = new Error(result.error ?? '暂时无法生成报告，请重试。') as Error & { status?: number };
        submitError.status = response.status;
        throw submitError;
      }
      router.push(`/reports/${result.reportId}`);
    } catch (cause) {
      setError(toUserErrorMessage(cause, 'grading'));
      setPhase('idle');
      inFlight.current = false;
    }
  }

  const visibleResponses = assessmentType === 'paper1' ? (level === 'SL' ? responses.slice(0, 1) : responses) : [];
  const showResponseHeadings = assessmentType === 'paper1' && level === 'HL';

  return (
    <section className="composer essay-composer" aria-label={isRevision ? '修改稿批改' : '作文批改'}>
      <form className="essay-composer__form" onSubmit={submit} aria-busy={phase === 'grading' || draftPhase === 'saving'}>
        <div className="essay-setup">
          <fieldset className="seg">
            <legend className="seg__legend">卷别</legend>
            <div className="seg__options">
              <label className="seg__option">
                <input type="radio" name="assessment" value="paper1" checked={assessmentType === 'paper1'} disabled={locked} onChange={() => changeAssessment('paper1')} />
                <span>Paper 1 文本分析</span>
              </label>
              <label className="seg__option">
                <input type="radio" name="assessment" value="paper2" checked={assessmentType === 'paper2'} disabled={locked} onChange={() => changeAssessment('paper2')} />
                <span>Paper 2 比较论文</span>
              </label>
            </div>
          </fieldset>
          <fieldset className="seg seg--level">
            <legend className="seg__legend">级别</legend>
            <div className="seg__options">
              <label className="seg__option">
                <input type="radio" name="level" value="SL" checked={level === 'SL'} disabled={locked} onChange={() => changeLevel('SL')} />
                <span>SL</span>
              </label>
              <label className="seg__option">
                <input type="radio" name="level" value="HL" checked={level === 'HL'} disabled={locked} onChange={() => changeLevel('HL')} />
                <span>HL</span>
              </label>
            </div>
          </fieldset>
        </div>

        {assessmentType === 'paper1' ? visibleResponses.map((response, index) => (
          <div className="essay-response" key={index}>
            {showResponseHeadings ? <h2 className="essay-response__title">应答 {index + 1}</h2> : null}
            <div className="essay-field">
              <label className="essay-label" htmlFor={`source-${index}`}>被分析原文 *</label>
              <MaterialUploadField
                id={`source-upload-${index}`}
                purpose="source"
                label="上传被分析原文文档"
                triggerLabel="上传原文"
                material={response.sourceFile}
                materials={response.sourceFiles}
                disabled={locked}
                onExtracted={(result) => applySourceMaterial(index, result)}
                onRemove={() => removeSourceMaterial(index)}
              >
                <textarea
                  id={`source-${index}`}
                  name={`source-${index}`}
                  required={!isImageMaterial(response.sourceFile)}
                  readOnly={locked}
                  maxLength={30_000}
                  placeholder="粘贴被分析原文…"
                  value={response.sourceText}
                  onChange={(event) => updateResponse(index, 'sourceText', event.target.value)}
                />
              </MaterialUploadField>
            </div>
            <div className="essay-field">
              <label className="essay-label" htmlFor={`question-${index}`}>引导题 *</label>
              <MaterialUploadField
                id={`guiding-upload-${index}`}
                purpose="guiding"
                label="上传引导题文档"
                triggerLabel="上传题目"
                material={response.guidingFile}
                disabled={locked}
                confirmBeforeUpload={() => shouldAcceptUploadedText(
                  response.guidingQuestion.trim(),
                  () => window.confirm('上传后将用识别出的引导题替换当前内容，是否继续？'),
                )}
                onExtracted={(result) => applyGuidingMaterial(index, result)}
                onRemove={() => removeGuidingMaterial(index)}
              >
                <input
                  id={`question-${index}`}
                  name={`question-${index}`}
                  required={!isImageMaterial(response.sourceFile)}
                  readOnly={locked}
                  maxLength={2_000}
                  placeholder="例如：作者如何表现归乡？"
                  value={response.guidingQuestion}
                  onChange={(event) => updateResponse(index, 'guidingQuestion', event.target.value)}
                />
              </MaterialUploadField>
            </div>
            <div className="essay-field">
              <label className="essay-label" htmlFor={`content-${index}`}>作文正文 *</label>
              <InlineTextUpload
                id={`upload-${index}`}
                label="上传作文文件"
                triggerLabel="上传作文"
                materials={response.contentFiles}
                textLength={response.content.length}
                disabled={locked}
                onRemove={() => clearResponseContentFiles(index)}
                onText={(text, _material, uploadedMaterials = []) => {
                  if (locked) return false;
                  clearStaleDraftSuccess();
                  setResponses((current) => current.map((item, responseIndex) => (
                    responseIndex === index ? appendContentUpload(item, text, uploadedMaterials) : item
                  )));
                  return true;
                }}
              >
                <textarea
                  id={`content-${index}`}
                  name={`content-${index}`}
                  className="essay-textarea"
                  required
                  readOnly={locked}
                  minLength={20}
                  maxLength={30_000}
                  placeholder="粘贴或输入你的作文正文…"
                  value={response.content}
                  onChange={(event) => updateResponse(index, 'content', event.target.value)}
                />
              </InlineTextUpload>
            </div>
          </div>
        )) : (
          <div className="essay-response">
            <div className="essay-field">
              <label className="essay-label" htmlFor="paper2-question">所答题目 *</label>
              <MaterialUploadField
                id="paper2-question-upload"
                purpose="question"
                label="上传所答题目文档"
                triggerLabel="上传题目"
                material={questionFile}
                disabled={locked}
                confirmBeforeUpload={() => shouldAcceptUploadedText(
                  question.trim(),
                  () => window.confirm('上传后将用识别出的所答题目替换当前内容，是否继续？'),
                )}
                onExtracted={(result) => applyQuestionMaterial(result)}
                onRemove={removeQuestionMaterial}
              >
                <input
                  id="paper2-question"
                  name="question"
                  required
                  readOnly={locked}
                  maxLength={2_000}
                  placeholder="例如：两位作者如何写孤独？"
                  value={question}
                  onChange={(event) => { clearStaleDraftSuccess(); setQuestion(event.target.value); }}
                />
              </MaterialUploadField>
            </div>
            <div className="essay-pair">
              <div className="essay-field">
                <label className="essay-label" htmlFor="work-1">作品一 *</label>
                <input className="essay-plain-input" id="work-1" name="work-1" required readOnly={locked} placeholder="例如：《红楼梦》" value={works[0]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([event.target.value, works[1]]); }} />
              </div>
              <div className="essay-field">
                <label className="essay-label" htmlFor="work-2">作品二 *</label>
                <input className="essay-plain-input" id="work-2" name="work-2" required readOnly={locked} placeholder="例如：《呐喊》" value={works[1]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([works[0], event.target.value]); }} />
              </div>
            </div>
            <div className="essay-field">
              <label className="essay-label" htmlFor="paper2-content">作文正文 *</label>
              <InlineTextUpload
                id="paper2-upload"
                label="上传作文文件"
                triggerLabel="上传作文"
                materials={contentFiles}
                textLength={content.length}
                disabled={locked}
                onRemove={() => { clearStaleDraftSuccess(); setContentFiles([]); }}
                onText={(text, _material, uploadedMaterials = []) => {
                  if (locked) return false;
                  clearStaleDraftSuccess();
                  setContent((current) => text.trim() ? joinRecognizedTexts([current, text]) : current);
                  setContentFiles((current) => appendMaterials(current, uploadedMaterials));
                  return true;
                }}
              >
                <textarea
                  id="paper2-content"
                  name="content"
                  className="essay-textarea"
                  required
                  readOnly={locked}
                  minLength={20}
                  maxLength={30_000}
                  placeholder="粘贴或输入你的比较论文正文…"
                  value={content}
                  onChange={(event) => { clearStaleDraftSuccess(); setContent(event.target.value); }}
                />
              </InlineTextUpload>
            </div>
          </div>
        )}

        {!canGenerateReport ? (
          <StatusMessage tone="info">机构试点功能，请联系机构管理员开通。</StatusMessage>
        ) : null}
        {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
        {draftPhase === 'success' ? <StatusMessage tone="success">草稿已保存</StatusMessage> : null}
        {draftPhase === 'error' ? <StatusMessage tone="error">{draftError}</StatusMessage> : null}

        <div className="essay-actions">
          <div className="essay-actions__buttons">
            {!canGenerateReport ? <a className="button button-secondary" href="/chat">返回学习答疑</a> : null}
            <Button type="button" variant="secondary" aria-label="保存草稿" disabled={locked || draftPhase === 'saving'} onClick={saveDraft}>
              {draftPhase === 'saving' ? '保存中…' : '保存草稿'}
            </Button>
            <Button type="submit" disabled={!canGenerateReport || locked || draftPhase === 'saving'}>{isRevision ? '重新批改' : '生成详细报告'}</Button>
          </div>
        </div>
        {phase !== 'idle' ? <SubmissionProgress phase={phase} /> : null}
      </form>
    </section>
  );
}
