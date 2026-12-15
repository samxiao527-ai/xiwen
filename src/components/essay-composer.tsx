'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AssessmentType, Level } from '@/lib/domain';
import { gradingInputSchema, type GradingInput } from '@/lib/grading/schema';
import { toUserErrorMessage } from '@/lib/ui-errors';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { StatusMessage } from '@/components/ui/status-message';
import { SubmissionProgress } from '@/components/submission-progress';
import { UploadField } from '@/components/upload-field';

type Paper1Response = { sourceText: string; guidingQuestion: string; content: string };
const emptyResponse = (): Paper1Response => ({ sourceText: '', guidingQuestion: '', content: '' });

export function EssayComposer({ initialInput, initialEssayId }: { initialInput?: GradingInput; initialEssayId?: string }) {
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

  useEffect(() => {
    if (initialInput || initialEssayId) return;
    const stored = sessionStorage.getItem('xiwen:report-handoff');
    if (!stored) return;
    sessionStorage.removeItem('xiwen:report-handoff');
    let raw: unknown;
    try { raw = JSON.parse(stored); } catch { return; }
    const parsed = gradingInputSchema.safeParse(raw);
    if (!parsed.success) return;
    const draft = parsed.data;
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
  }, [initialEssayId, initialInput]);

  function changeLevel(next: Level) {
    setLevel(next);
    if (assessmentType === 'paper1') {
      setResponses((current) => next === 'HL' ? [current[0], current[1] ?? emptyResponse()] : [current[0]]);
    }
  }

  function changeAssessment(next: AssessmentType) {
    setAssessmentType(next);
    if (next === 'paper1') setResponses((current) => level === 'HL' ? [current[0], current[1] ?? emptyResponse()] : [current[0]]);
  }

  function updateResponse(index: number, field: keyof Paper1Response, value: string) {
    setResponses((current) => current.map((response, responseIndex) => responseIndex === index ? { ...response, [field]: value } : response));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPhase('grading');
    setError('');
    const payload = assessmentType === 'paper1'
      ? { course: 'language_literature', level, assessmentType, responses, essayId }
      : { course: 'language_literature', level, assessmentType, question, works, content, essayId };
    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { reportId?: string; error?: string };
      if (!response.ok || !result.reportId) throw new Error(result.error ?? '暂时无法生成报告，请重试。');
      router.push(`/reports/${result.reportId}`);
    } catch (cause) {
      setError(toUserErrorMessage(cause, 'grading'));
      setPhase('idle');
    }
  }

  return (
    <section className="composer" aria-labelledby="composer-heading">
      <div className="section-heading">
        <p className="eyebrow">{essayId ? '修改稿重新批改' : '本次批改'}</p>
        <h2 id="composer-heading">{essayId ? '在原稿基础上修改，历史版本会保留' : '把文章放在评分标准旁边看'}</h2>
        <p>当前激活：语言与文学（2021 考纲）。所有带 * 字段必填。</p>
      </div>
      <form onSubmit={submit} aria-busy={phase === 'grading'}>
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
              <input id="paper2-question" name="question" required value={question} onChange={(event) => setQuestion(event.target.value)} />
            </Field>
            <div className="two-columns">
              <Field id="work-1" label="作品一 *"><input id="work-1" name="work-1" required value={works[0]} onChange={(event) => setWorks([event.target.value, works[1]])} /></Field>
              <Field id="work-2" label="作品二 *"><input id="work-2" name="work-2" required value={works[1]} onChange={(event) => setWorks([works[0], event.target.value])} /></Field>
            </div>
            <Field id="paper2-content" label="作文正文 *">
              <textarea id="paper2-content" name="content" className="essay-textarea" required minLength={20} maxLength={30_000} value={content} onChange={(event) => setContent(event.target.value)} />
            </Field>
            <UploadField id="paper2-upload" onText={setContent} />
          </fieldset>
        )}

        {error ? <StatusMessage tone="error">{error} 修改后可再次提交，已填写内容不会丢失。</StatusMessage> : null}
        {phase === 'idle' ? (
          <div className="form-actions">
            <p>评分通常在 60 秒内完成；引用未通过核验时不会显示分数。</p>
            <Button type="submit">{essayId ? '重新批改，消耗 1 次' : '生成详细报告'}</Button>
          </div>
        ) : <SubmissionProgress phase={phase} />}
      </form>
    </section>
  );
}
