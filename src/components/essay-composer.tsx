'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AssessmentType, Level } from '@/lib/domain';
import type { GradingInput } from '@/lib/grading/schema';
import type { MaterialRef, MaterialUploadResult } from '@/lib/grading/materials';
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
import { MaterialUploadField } from '@/components/material-upload-field';
import { SubmissionProgress } from '@/components/submission-progress';
import { UploadField } from '@/components/upload-field';

type Paper1Response = {
  sourceText: string;
  guidingQuestion: string;
  content: string;
  sourceFile?: MaterialRef;
  guidingFile?: MaterialRef;
};
const emptyResponse = (): Paper1Response => ({ sourceText: '', guidingQuestion: '', content: '' });
const uploadHint = '上传作文并自动填入，或直接粘贴到下方。支持 TXT、MD、DOCX、PDF 与 JPG、PNG、GIF、WEBP 图片，最大 5 MiB；图片会自动 OCR 提取文字。';
const sourceUploadHint = '拖入或点击上传 PDF、Word（DOCX）、TXT/MD 或图片，最大 5 MiB；图片自动 OCR。文档中含引导题时，AI 会识别并填入下方引导题。';
const guidingUploadHint = '拖入或点击上传 PDF、Word（DOCX）、TXT/MD 或图片，最大 5 MiB；AI 从文档中提取引导题，回填到上方，可再编辑。';
const questionUploadHint = '拖入或点击上传 PDF、Word（DOCX）、TXT/MD 或图片，最大 5 MiB；AI 从文档中提取所答题目，回填到上方，可再编辑。';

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

  function applySourceMaterial(index: number, result: MaterialUploadResult): boolean {
    if (locked) return false;
    clearStaleDraftSuccess();
    setResponses((current) => current.map((response, responseIndex) => {
      if (responseIndex !== index) return response;
      const next: Paper1Response = { ...response, sourceText: result.text, sourceFile: result.material };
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

  function buildPayload(): GradingInput {
    return assessmentType === 'paper1'
      ? { course: 'language_literature', level, assessmentType, responses: level === 'SL' ? responses.slice(0, 1) : responses, essayId }
      : { course: 'language_literature', level, assessmentType, question, works, content, essayId, questionFile };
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
    <section className="composer essay-composer" aria-labelledby="composer-heading">
      <div className="section-heading essay-composer__heading">
        <p className="eyebrow">{isRevision ? '修改稿重新批改' : '本次批改'}</p>
        <h2 id="composer-heading">{isRevision ? '修改作文内容' : '作文信息'}</h2>
        <p>2021 版评分细则 · AI 非官方评估。适用 2021 版课程结构；最新考试要求请以学校与 IB 官方文件为准。所有带 * 字段必填。</p>
      </div>
      <ol className="essay-composer__guide" aria-label="填写指引">
        <li><span aria-hidden="true">1</span>选择卷别与级别</li>
        <li><span aria-hidden="true">2</span>填写或上传材料，引导题可由 AI 提取</li>
        <li><span aria-hidden="true">3</span>上传或粘贴作文正文</li>
      </ol>
      <form className="essay-composer__form" onSubmit={submit} aria-busy={phase === 'grading' || draftPhase === 'saving'}>
        <section className="essay-composer__card essay-composer__setup" aria-labelledby="composer-setup-heading">
          <div className="essay-composer__card-head">
            <span className="essay-composer__step" aria-hidden="true">01</span>
            <div className="essay-composer__card-copy">
              <h3 id="composer-setup-heading">考核类型与级别</h3>
              <p>先确认卷别和级别，我们会按对应的评分维度准备报告。</p>
            </div>
          </div>
          <div className="choice-grid essay-composer__choices">
            <fieldset className="essay-composer__fieldset">
              <legend>考核类型 *</legend>
              <div className="essay-composer__options">
                <label className="choice-option">
                  <input type="radio" name="assessment" value="paper1" checked={assessmentType === 'paper1'} disabled={locked} onChange={() => changeAssessment('paper1')} />
                  <span className="choice-option__body">
                    <span className="choice-option__title">Paper 1 文本分析</span>
                    <span className="choice-option__desc">分析单篇文本，需要被分析原文与引导题。</span>
                  </span>
                </label>
                <label className="choice-option">
                  <input type="radio" name="assessment" value="paper2" checked={assessmentType === 'paper2'} disabled={locked} onChange={() => changeAssessment('paper2')} />
                  <span className="choice-option__body">
                    <span className="choice-option__title">Paper 2 比较论文</span>
                    <span className="choice-option__desc">比较两部作品，需要所答题目与作品名称。</span>
                  </span>
                </label>
              </div>
            </fieldset>
            <fieldset className="essay-composer__fieldset essay-composer__fieldset--level">
              <legend>课程级别 *</legend>
              <div className="essay-composer__options essay-composer__options--level">
                <label className="choice-option choice-option--level">
                  <input type="radio" name="level" value="SL" checked={level === 'SL'} disabled={locked} onChange={() => changeLevel('SL')} aria-describedby="level-hint" />
                  <span className="choice-option__body">
                    <span className="choice-option__title">SL</span>
                  </span>
                </label>
                <label className="choice-option choice-option--level">
                  <input type="radio" name="level" value="HL" checked={level === 'HL'} disabled={locked} onChange={() => changeLevel('HL')} aria-describedby="level-hint" />
                  <span className="choice-option__body">
                    <span className="choice-option__title">HL</span>
                  </span>
                </label>
              </div>
              <p className="field-hint essay-composer__level-hint" id="level-hint">SL：Paper 1 一篇应答；HL：Paper 1 两篇应答。</p>
            </fieldset>
          </div>
        </section>

        {assessmentType === 'paper1' ? (level === 'SL' ? responses.slice(0, 1) : responses).map((response, index) => (
          <section className="response-panel essay-composer__card essay-composer__card--response" key={index} aria-labelledby={`response-heading-${index}`}>
            <div className="essay-composer__card-head">
              <span className="essay-composer__step" aria-hidden="true">{String(index + 2).padStart(2, '0')}</span>
              <div className="essay-composer__card-copy">
                <h3 id={`response-heading-${index}`}>应答 {index + 1}</h3>
                <p>提供被分析原文、引导题与作文正文；可上传文档，由 AI 自动提取文字与引导题。</p>
              </div>
            </div>
            <div className="essay-composer__card-body">
              <div className="essay-composer__group">
                <div className="essay-composer__group-head">
                  <span className="essay-composer__group-title">题目与原文</span>
                  <span className="essay-composer__group-note">必填 · 上传后请核对识别结果</span>
                </div>
                <div className="essay-composer__material">
                  <Field id={`source-${index}`} label="被分析原文 *" hint="没有原文就无法可靠评价理解与诠释。">
                    <textarea id={`source-${index}`} name={`source-${index}`} required readOnly={locked} maxLength={30_000} placeholder="粘贴被分析原文，或在下方上传原文文档或图片…" value={response.sourceText} onChange={(event) => updateResponse(index, 'sourceText', event.target.value)} />
                  </Field>
                  <MaterialUploadField
                    id={`source-upload-${index}`}
                    purpose="source"
                    label="上传被分析原文文档"
                    hint={sourceUploadHint}
                    material={response.sourceFile}
                    disabled={locked}
                    confirmBeforeUpload={() => shouldAcceptUploadedText(
                      `${response.sourceText.trim()}${response.guidingQuestion.trim()}`,
                      () => window.confirm('上传后将替换当前的被分析原文，并可能更新已填写的引导题。是否继续？'),
                    )}
                    onExtracted={(result) => applySourceMaterial(index, result)}
                  />
                </div>
                <div className="essay-composer__material">
                  <Field id={`question-${index}`} label="引导题 *" hint="可直接填写；若已出现在上方原文文档中，上传原文后会自动识别并填入。">
                    <input id={`question-${index}`} name={`question-${index}`} required readOnly={locked} maxLength={2_000} placeholder="例如：作者如何通过意象表现归乡经验？" value={response.guidingQuestion} onChange={(event) => updateResponse(index, 'guidingQuestion', event.target.value)} />
                  </Field>
                  <MaterialUploadField
                    id={`guiding-upload-${index}`}
                    purpose="guiding"
                    label="上传引导题文档"
                    hint={guidingUploadHint}
                    material={response.guidingFile}
                    disabled={locked}
                    confirmBeforeUpload={() => shouldAcceptUploadedText(
                      response.guidingQuestion.trim(),
                      () => window.confirm('上传后将用识别出的引导题替换当前内容，是否继续？'),
                    )}
                    onExtracted={(result) => applyGuidingMaterial(index, result)}
                  />
                </div>
              </div>
              <div className="essay-composer__group">
                <div className="essay-composer__group-head">
                  <span className="essay-composer__group-title">作文正文</span>
                  <span className="essay-composer__group-note">必填 · 至少 20 字</span>
                </div>
                <UploadField id={`upload-${index}`} hint={uploadHint} disabled={locked} onText={(text) => {
                  if (locked || !shouldAcceptUploadedText(response.content, () => window.confirm('上传解析结果将替换当前作文正文，是否继续？'))) return false;
                  updateResponse(index, 'content', text);
                  return true;
                }} />
                <Field id={`content-${index}`} label="作文正文 *" hint="可直接粘贴，或上传作文文件自动填入。保留原有段落，分段越清晰，批注定位越准确。">
                  <textarea id={`content-${index}`} name={`content-${index}`} className="essay-textarea" required readOnly={locked} minLength={20} maxLength={30_000} placeholder="粘贴或输入你的作文正文…" value={response.content} onChange={(event) => updateResponse(index, 'content', event.target.value)} />
                </Field>
              </div>
            </div>
          </section>
        )) : (
          <section className="response-panel essay-composer__card essay-composer__card--response" aria-labelledby="paper2-composer-heading">
            <div className="essay-composer__card-head">
              <span className="essay-composer__step" aria-hidden="true">02</span>
              <div className="essay-composer__card-copy">
                <h3 id="paper2-composer-heading">比较论文</h3>
                <p>填写所答题目与两部作品，再上传或粘贴作文正文；题目文档可交给 AI 提取。</p>
              </div>
            </div>
            <div className="essay-composer__card-body">
              <div className="essay-composer__group">
                <div className="essay-composer__group-head">
                  <span className="essay-composer__group-title">所答题目与作品</span>
                  <span className="essay-composer__group-note">必填 · 上传后请核对识别结果</span>
                </div>
                <Field id="paper2-question" label="所答题目 *" hint="填写你实际作答的比较论文题目，或上传题目文档由 AI 提取。">
                  <input id="paper2-question" name="question" required readOnly={locked} maxLength={2_000} placeholder="输入或由文档提取引导题（所答题目）…" value={question} onChange={(event) => { clearStaleDraftSuccess(); setQuestion(event.target.value); }} />
                </Field>
                <MaterialUploadField
                  id="paper2-question-upload"
                  purpose="question"
                  label="上传所答题目文档"
                  hint={questionUploadHint}
                  material={questionFile}
                  disabled={locked}
                  confirmBeforeUpload={() => shouldAcceptUploadedText(
                    question.trim(),
                    () => window.confirm('上传后将用识别出的所答题目替换当前内容，是否继续？'),
                  )}
                  onExtracted={(result) => applyQuestionMaterial(result)}
                />
                <div className="two-columns essay-composer__works">
                  <Field id="work-1" label="作品一 *"><input id="work-1" name="work-1" required readOnly={locked} placeholder="例如：《红楼梦》" value={works[0]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([event.target.value, works[1]]); }} /></Field>
                  <Field id="work-2" label="作品二 *"><input id="work-2" name="work-2" required readOnly={locked} placeholder="例如：《呐喊》" value={works[1]} onChange={(event) => { clearStaleDraftSuccess(); setWorks([works[0], event.target.value]); }} /></Field>
                </div>
              </div>
              <div className="essay-composer__group">
                <div className="essay-composer__group-head">
                  <span className="essay-composer__group-title">作文正文</span>
                  <span className="essay-composer__group-note">必填 · 至少 20 字</span>
                </div>
                <UploadField id="paper2-upload" hint={uploadHint} disabled={locked} onText={(text) => {
                  if (locked || !shouldAcceptUploadedText(content, () => window.confirm('上传解析结果将替换当前作文正文，是否继续？'))) return false;
                  clearStaleDraftSuccess();
                  setContent(text);
                  return true;
                }} />
                <Field id="paper2-content" label="作文正文 *" hint="可直接粘贴，或上传作文文件自动填入。保留原有段落，分段越清晰，批注定位越准确。">
                  <textarea id="paper2-content" name="content" className="essay-textarea" required readOnly={locked} minLength={20} maxLength={30_000} placeholder="粘贴或输入你的比较论文正文…" value={content} onChange={(event) => { clearStaleDraftSuccess(); setContent(event.target.value); }} />
                </Field>
              </div>
            </div>
          </section>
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
        <div className="form-actions essay-composer__actions">
          <div className="essay-composer__actions-note">
            <p>评分通常在 60 秒内完成；引用未通过核验时不会显示分数。</p>
            <p className="essay-composer__actions-sub">上传的原件会随草稿与报告保存，可在报告中回看。</p>
          </div>
          <div className="essay-composer__actions-buttons">
            {!canGenerateReport ? <a className="button button-secondary" href="/chat">返回免费答疑</a> : null}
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
