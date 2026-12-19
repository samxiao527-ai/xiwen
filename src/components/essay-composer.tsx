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

export function EssayComposer({ currentUserId, initialInput, initialEssayId }: { currentUserId: string; initialInput?: GradingInput; initialEssayId?: string }) {
  const router = useRouter();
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
    if (assessmentType === 'paper1') {
      setResponses((current) => next === 'HL' ? [current[0], current[1] ?? emptyResponse()] : [current[0]]);
    }
  }

  function changeAssessment(next: AssessmentType) {
    clearStaleDraftSuccess();
    setAssessmentType(next);
    if (next === 'paper1') setResponses((current) => level === 'HL' ? [current[0], current[1] ?? emptyResponse()] : [current[0]]);
  }

  function updateResponse(index: number, field: keyof Paper1Response, value: string) {
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => responseIndex === index ? { ...response, [field]: value } : response));
  }

  function buildPayload(): GradingInput {
    return assessmentType === 'paper1'
      ? { course: 'language_literature', level, assessmentType, responses, essayId }
      : { course: 'language_literature', level, assessmentType, question, works, content, essayId };
  }

  async function saveDraft() {
    if (inFlight.current) return;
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
    if (inFlight.current) return;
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
      if (!response.ok || !result.reportId) throw new Error(result.error ?? '暂时无法生成报告，请重试。');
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
        <p className="eyebrow">{essayId ? '修改稿重新批改' : '本次批改'}</p>
        <h2 id="composer-heading">{essayId ? '在原稿基础上修改，历史版本会保留' : '把文章放在评分标准旁边看'}</h2>
        <p>2021 版评分细则 · AI 非官方评估。适用 2021 版课程结构；最新考试要求请以学校与 IB 官方文件为准。所有带 * 字段必填。</p>
      </div>
      <form onSubmit={submit} aria-busy={phase === 'grading' || draftPhase === 'saving'}>
        <div className="choice-grid">
          <fieldset>
            <legend>考核类型 *</legend>
            <label><input type="radio" name="assessment" value="paper1" checked={assessmentType === 'paper1'} onChange={() => changeAssessment('paper1')} /> Paper 1 文本分析</label>
            <label><input type="radio" name="assessment" value="paper2" checked={assessmentType === 'paper2'} onChange={() => changeAssessment('paper2')} /> Paper 2 比较论文</label>
          </fieldset>
          <fieldset>
            <legend>课程级别 *</legend>
            <label><input type="radio" name="level" value="SL" checked={level === 'SL'} onChange={() => changeLevel('SL')} /> SL</label>
            <label><input type="radio" name="level" value="HL" checked={level === 'HL'} onChange={() => changeLevel('HL')} /> HL</label>
          </fieldset>
        </div>

        {assessmentType === 'paper1' ? responses.map((response, index) => (
          <fieldset className="response-panel" key={index}>
            <legend><h3>应答 {index + 1}</h3></legend>
            <Field id={`source-${index}`} label="被分析原文 *" hint="没有原文就无法可靠评价理解与诠释。">
              <textarea id={`source-${index}`} name={`source-${index}`} required maxLength={30_000} value={response.sourceText} onChange={(event) => updateResponse(index, 'sourceText', event.target.value)} />
            </Field>
            <Field id={`question-${index}`} label="引导题 *">
              <input id={`question-${index}`} name={`question-${index}`} required maxLength={2_000} value={response.guidingQuestion} onChange={(event) => updateResponse(index, 'guidingQuestion', event.target.value)} />
            </Field>
            <Field id={`content-${index}`} label="作文正文 *">
              <textarea id={`content-${index}`} name={`content-${index}`} className="essay-textarea" required minLength={20} maxLength={30_000} value={response.content} onChange={(event) => updateResponse(index, 'content', event.target.value)} />
            </Field>
            <UploadField id={`upload-${index}`} onText={(text) => updateResponse(index, 'content', text)} />
          </fieldset>
        )) : (
          <fieldset className="response-panel">
            <legend><h3>比较论文</h3></legend>
            <Field id="paper2-question" label="所答题目 *">
              <input id="paper2-question" name="question" required value={question} onChange={(event) => { clearStaleDraftSuccess(); setQuestion(event.target.value); }} />
            </Field>
            <div className="two-columns">
              <Field id="work-1" label="作品一 *"><input id="work-1" name="work-1" required value={works[0]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([event.target.value, works[1]]); }} /></Field>
              <Field id="work-2" label="作品二 *"><input id="work-2" name="work-2" required value={works[1]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([works[0], event.target.value]); }} /></Field>
            </div>
            <Field id="paper2-content" label="作文正文 *">
              <textarea id="paper2-content" name="content" className="essay-textarea" required minLength={20} maxLength={30_000} value={content} onChange={(event) => { clearStaleDraftSuccess(); setContent(event.target.value); }} />
            </Field>
            <UploadField id="paper2-upload" onText={(text) => { clearStaleDraftSuccess(); setContent(text); }} />
          </fieldset>
        )}

        {error ? <StatusMessage tone="error">{error} 修改后可再次提交，已填写内容不会丢失。</StatusMessage> : null}
        {draftPhase === 'success' ? <StatusMessage tone="success">草稿已保存</StatusMessage> : null}
        {draftPhase === 'error' ? <StatusMessage tone="error">{draftError}</StatusMessage> : null}
        {phase === 'idle' ? (
          <div className="form-actions">
            <p>评分通常在 60 秒内完成；引用未通过核验时不会显示分数。</p>
            <Button type="button" variant="secondary" aria-label="保存草稿" disabled={draftPhase === 'saving'} onClick={saveDraft}>
              {draftPhase === 'saving' ? '保存中…' : '保存草稿'}
            </Button>
            <Button type="submit" disabled={draftPhase === 'saving'}>{essayId ? '重新批改，消耗 1 次' : '生成详细报告'}</Button>
          </div>
        ) : <SubmissionProgress phase={phase} />}
      </form>
    </section>
  );
}
