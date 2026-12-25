'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AssessmentType, Level } from '@/lib/domain';
import type { GradingInput } from '@/lib/grading/schema';
import { readReportHandoff } from '@/lib/report-handoff';
import {
  resetCancelledSubmissionKey,
  resolveSubmissionKey,
  type SubmissionKeyState,
} from '@/lib/grading/submission';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { StatusMessage } from '@/components/ui/status-message';
import { SubmissionProgress } from '@/components/submission-progress';
import { UploadField } from '@/components/upload-field';

type Paper1Response = { sourceText: string; guidingQuestion: string; content: string };
const emptyResponse = (): Paper1Response => ({ sourceText: '', guidingQuestion: '', content: '' });
const uploadHint = '上传作文并自动填入，或直接粘贴到下方。支持 TXT、MD、DOCX、PDF 与 JPG、PNG、GIF、WEBP 图片，最大 5 MiB；图片会自动 OCR 提取文字。';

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
  const [works, setWorks] = useState<[string, string]>(paper2?.works ?? ['', '']);
  const [content, setContent] = useState(paper2?.content ?? '');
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
      setWorks(draft.works);
      setContent(draft.content);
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

  function updateResponse(index: number, field: keyof Paper1Response, value: string) {
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => responseIndex === index ? { ...response, [field]: value } : response));
  }

  function buildPayload(): GradingInput {
    return assessmentType === 'paper1'
      ? { course: 'language_literature', level, assessmentType, responses: level === 'SL' ? responses.slice(0, 1) : responses, essayId }
      : { course: 'language_literature', level, assessmentType, question, works, content, essayId };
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

  return (
    <section className="composer" aria-labelledby="composer-heading">
      <div className="section-heading">
        <p className="eyebrow">{isRevision ? '修改稿重新批改' : '本次批改'}</p>
        <h2 id="composer-heading">{isRevision ? '修改作文内容' : '作文信息'}</h2>
        <p>2021 版评分细则 · AI 非官方评估。适用 2021 版课程结构；最新考试要求请以学校与 IB 官方文件为准。所有带 * 字段必填。</p>
      </div>
      <form onSubmit={submit} aria-busy={phase === 'grading' || draftPhase === 'saving'}>
        <div className="choice-grid">
          <fieldset>
            <legend>考核类型 *</legend>
            <label><input type="radio" name="assessment" value="paper1" checked={assessmentType === 'paper1'} disabled={locked} onChange={() => changeAssessment('paper1')} /> Paper 1 文本分析</label>
            <label><input type="radio" name="assessment" value="paper2" checked={assessmentType === 'paper2'} disabled={locked} onChange={() => changeAssessment('paper2')} /> Paper 2 比较论文</label>
          </fieldset>
          <fieldset>
            <legend>课程级别 *</legend>
            <label><input type="radio" name="level" value="SL" checked={level === 'SL'} disabled={locked} onChange={() => changeLevel('SL')} /> SL</label>
            <label><input type="radio" name="level" value="HL" checked={level === 'HL'} disabled={locked} onChange={() => changeLevel('HL')} /> HL</label>
          </fieldset>
        </div>

        {assessmentType === 'paper1' ? (level === 'SL' ? responses.slice(0, 1) : responses).map((response, index) => (
          <fieldset className="response-panel" key={index}>
            <legend><h3>应答 {index + 1}</h3></legend>
            <Field id={`source-${index}`} label="被分析原文 *" hint="没有原文就无法可靠评价理解与诠释。">
              <textarea id={`source-${index}`} name={`source-${index}`} required readOnly={locked} maxLength={30_000} value={response.sourceText} onChange={(event) => updateResponse(index, 'sourceText', event.target.value)} />
            </Field>
            <Field id={`question-${index}`} label="引导题 *">
              <input id={`question-${index}`} name={`question-${index}`} required readOnly={locked} maxLength={2_000} value={response.guidingQuestion} onChange={(event) => updateResponse(index, 'guidingQuestion', event.target.value)} />
            </Field>
            <UploadField id={`upload-${index}`} hint={uploadHint} disabled={locked} onText={(text) => {
              if (locked || !shouldAcceptUploadedText(response.content, () => window.confirm('上传解析结果将替换当前作文正文，是否继续？'))) return false;
              updateResponse(index, 'content', text);
              return true;
            }} />
            <Field id={`content-${index}`} label="作文正文 *">
              <textarea id={`content-${index}`} name={`content-${index}`} className="essay-textarea" required readOnly={locked} minLength={20} maxLength={30_000} value={response.content} onChange={(event) => updateResponse(index, 'content', event.target.value)} />
            </Field>
          </fieldset>
        )) : (
          <fieldset className="response-panel">
            <legend><h3>比较论文</h3></legend>
            <Field id="paper2-question" label="所答题目 *">
              <input id="paper2-question" name="question" required readOnly={locked} value={question} onChange={(event) => { clearStaleDraftSuccess(); setQuestion(event.target.value); }} />
            </Field>
            <div className="two-columns">
              <Field id="work-1" label="作品一 *"><input id="work-1" name="work-1" required readOnly={locked} value={works[0]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([event.target.value, works[1]]); }} /></Field>
              <Field id="work-2" label="作品二 *"><input id="work-2" name="work-2" required readOnly={locked} value={works[1]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([works[0], event.target.value]); }} /></Field>
            </div>
            <UploadField id="paper2-upload" hint={uploadHint} disabled={locked} onText={(text) => {
              if (locked || !shouldAcceptUploadedText(content, () => window.confirm('上传解析结果将替换当前作文正文，是否继续？'))) return false;
              clearStaleDraftSuccess();
              setContent(text);
              return true;
            }} />
            <Field id="paper2-content" label="作文正文 *">
              <textarea id="paper2-content" name="content" className="essay-textarea" required readOnly={locked} minLength={20} maxLength={30_000} value={content} onChange={(event) => { clearStaleDraftSuccess(); setContent(event.target.value); }} />
            </Field>
          </fieldset>
        )}

        {!canGenerateReport ? (
          <StatusMessage tone="info">
            机构试点功能，请联系机构管理员开通。你仍可填写作文、上传文件和保存草稿，免费答疑不受影响。
          </StatusMessage>
        ) : null}
        {error ? <StatusMessage tone="error">{error} 修改后可再次提交，已填写内容不会丢失。</StatusMessage> : null}
        {draftPhase === 'success' ? <StatusMessage tone="success">草稿已保存</StatusMessage> : null}
        {draftPhase === 'error' ? <StatusMessage tone="error">{draftError}</StatusMessage> : null}
        {phase !== 'idle' ? <p role="status">本次提交内容已锁定，生成完成后可继续修改</p> : null}
        <div className="form-actions">
          <p>评分通常在 60 秒内完成；引用未通过核验时不会显示分数。</p>
          {!canGenerateReport ? <a className="button button-secondary" href="/chat">返回免费答疑</a> : null}
          <Button type="button" variant="secondary" aria-label="保存草稿" disabled={locked || draftPhase === 'saving'} onClick={saveDraft}>
            {draftPhase === 'saving' ? '保存中…' : '保存草稿'}
          </Button>
          <Button type="submit" disabled={!canGenerateReport || locked || draftPhase === 'saving'}>{isRevision ? '重新批改' : '生成详细报告'}</Button>
        </div>
        {phase !== 'idle' ? <SubmissionProgress phase={phase} /> : null}
      </form>
    </section>
  );
}
