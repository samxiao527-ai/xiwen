'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Citation } from '@/lib/knowledge/types';
import { buildWorkspaceResponse, type FeedbackTab, type ReportAnchor } from '@/lib/grading/report-workspace';
import { Button } from '@/components/ui/button';
import { CitationDrawer } from '@/components/citation-drawer';
import { MaterialLink } from '@/components/material-attachment';
import { RevisionHistory } from '@/components/revision-history';
import type { LongitudinalReportViewProps } from '@/components/longitudinal-report-view';
import type { GradingInput } from '@/lib/grading/schema';
import { EssayPanel } from './essay-panel';
import { SourcePanel } from './source-panel';
import { FeedbackPanel } from './feedback-panel';
import { ReportPrintContent } from './report-print-content';
import { ReflectionPanel, type ReportReflectionTurn } from './reflection-panel';

type MobileView = 'source' | 'essay' | 'feedback';
type NavigationRequest = { anchorId: string; destination: MobileView; requestId: number };
type LocateOrigin = { anchorId: string; kind: 'evidence' | 'suggestion' };

export function ReportWorkspace({ report, reportId, title, history, revisionId, comparison = null, sample = false, gradingInput, reflectionTurns }: LongitudinalReportViewProps & { gradingInput: GradingInput | null; reflectionTurns: ReportReflectionTurn[] }) {
  const [activeResponse, setActiveResponse] = useState(0);
  const [activeTab, setActiveTab] = useState<FeedbackTab>('overview');
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [navigation, setNavigation] = useState<NavigationRequest | null>(null);
  const [locateOrigin, setLocateOrigin] = useState<LocateOrigin | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigationId = useRef(0);
  // 定位闭环：记录「定位原文/学生稿」触发按钮与「返回批注/建议」时的焦点恢复目标。
  const locateTriggerRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const isPaper1 = report.assessmentType === 'paper1';

  // 中屏断点订阅走 useSyncExternalStore：初始默认视图按断点取值，
  // 断点变化不再强制重置用户手动选择的视图（仅 Paper 2 无原文视图时回退）。
  const subscribeMidRange = useCallback((onStoreChange: () => void) => {
    if (typeof window === 'undefined') return () => {};
    const query = window.matchMedia('(min-width: 821px) and (max-width: 1180px)');
    query.addEventListener('change', onStoreChange);
    return () => query.removeEventListener('change', onStoreChange);
  }, []);
  const inMidRange = useSyncExternalStore(
    subscribeMidRange,
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 821px) and (max-width: 1180px)').matches,
    () => false,
  );
  // 用户手动选择的视图；未选择前跟随当前断点默认（中屏学生稿，其余反馈）。
  const [userView, setUserView] = useState<MobileView | null>(null);
  const mobileView: MobileView = userView === 'source' && !isPaper1
    ? 'essay'
    : userView ?? (inMidRange ? 'essay' : 'feedback');

  const model = useMemo(
    () => buildWorkspaceResponse(report, gradingInput, activeResponse),
    [report, gradingInput, activeResponse],
  );
  const activePaper1Response = gradingInput?.assessmentType === 'paper1'
    ? gradingInput.responses[activeResponse] ?? null
    : null;
  const paper2QuestionFile = gradingInput?.assessmentType === 'paper2' ? gradingInput.questionFile : undefined;
  const selectedAnchor = selectedAnchorId
    ? [...model.evidence, ...model.suggestions].find((anchor) => anchor.id === selectedAnchorId) ?? null
    : null;
  const reflectionAnchor = selectedAnchor ? {
    id: selectedAnchor.id,
    label: selectedAnchor.kind === 'evidence'
      ? `批注 ${selectedAnchor.displayIndex + 1}`
      : `建议 ${selectedAnchor.displayIndex + 1}`,
  } : null;
  const reflectionAvailable = gradingInput?.assessmentType === 'paper1'
    && Boolean(gradingInput.responses[activeResponse]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelector<HTMLElement>('.report-workspace__source-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
    root.querySelector<HTMLElement>('.report-workspace__essay-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
    root.querySelector<HTMLElement>('.report-workspace__feedback-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeResponse]);

  useEffect(() => {
    if (!navigation) return;
    const frame = window.requestAnimationFrame(() => {
      const root = rootRef.current;
      const selector = navigation.destination === 'feedback'
        ? 'data-feedback-anchor'
        : navigation.destination === 'source' ? 'data-source-anchor' : 'data-origin-anchor';
      const target = root?.querySelector<HTMLElement>(`[${selector}="${navigation.anchorId}"]`);
      if (!target) return;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
      // 通用焦点恢复：返回回程优先把焦点还给触发按钮（如「定位学生稿」）；
      // 触发按钮已不在文档中时回退到定位目标卡片本身。
      const restore = restoreFocusRef.current;
      restoreFocusRef.current = null;
      const focusTarget = restore && restore.isConnected ? restore : target;
      focusTarget.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [navigation]);

  // 捕获阶段记录被点击的「定位原文/学生稿」按钮，作为「返回批注/建议」的焦点恢复目标。
  function captureLocateTrigger(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target : null;
    const trigger = target?.closest<HTMLElement>('.report-workspace__locate');
    if (trigger) locateTriggerRef.current = trigger;
  }

  function clearLocateState() {
    setLocateOrigin(null);
    locateTriggerRef.current = null;
  }

  function activateAnchor(anchor: ReportAnchor, source: MobileView, feedbackTarget: 'source' | 'essay' = 'essay') {
    const destination: MobileView = source === 'feedback'
      ? isPaper1 ? feedbackTarget : 'essay'
      : 'feedback';
    if (source !== 'feedback' && !anchor.target && !anchor.sourceTarget) return;
    if (source === 'feedback' && !(feedbackTarget === 'source' ? anchor.sourceTarget : anchor.target)) return;
    if (selectedAnchorId === anchor.id && navigation?.destination === destination) {
      setSelectedAnchorId(null);
      setNavigation(null);
      clearLocateState();
      return;
    }
    if (source === 'feedback') {
      // 从批注/建议卡片定位到原文或学生稿：记录触发点供「返回批注/建议」使用。
      setLocateOrigin({ anchorId: anchor.id, kind: anchor.kind });
    } else {
      // 从正文标记回到反馈：定位闭环已完成，清空返回入口。
      clearLocateState();
    }
    if (source !== 'feedback') setActiveTab(anchor.kind === 'evidence' ? 'annotations' : 'suggestions');
    setUserView(destination);
    setSelectedAnchorId(anchor.id);
    navigationId.current += 1;
    setNavigation({ anchorId: anchor.id, destination, requestId: navigationId.current });
  }

  function returnFromLocate() {
    const origin = locateOrigin;
    if (!origin) return;
    const anchor = [...model.evidence, ...model.suggestions].find((item) => item.id === origin.anchorId);
    if (!anchor) {
      // 旧报告/无建议降级：触发卡片已不存在时入口自行失效。
      clearLocateState();
      return;
    }
    setActiveTab(anchor.kind === 'evidence' ? 'annotations' : 'suggestions');
    setUserView('feedback');
    setSelectedAnchorId(anchor.id);
    restoreFocusRef.current = locateTriggerRef.current;
    locateTriggerRef.current = null;
    setLocateOrigin(null);
    navigationId.current += 1;
    setNavigation({ anchorId: anchor.id, destination: 'feedback', requestId: navigationId.current });
  }

  function changeTab(tab: FeedbackTab) {
    setActiveTab(tab);
    setSelectedAnchorId(null);
    setNavigation(null);
    clearLocateState();
  }

  function changeResponse(responseIndex: number) {
    setActiveResponse(responseIndex);
    setSelectedAnchorId(null);
    setNavigation(null);
    clearLocateState();
  }

  function changeMobileView(view: MobileView) {
    // 用户手动切回反馈视图视为定位闭环结束，隐藏「返回批注/建议」。
    if (view === 'feedback') clearLocateState();
    setUserView(view);
  }

  return (
    <div className="report-workspace" ref={rootRef} data-assessment={report.assessmentType} onClickCapture={captureLocateTrigger}>
      <div className="report-workspace__screen">
        <Link className="report-back no-print" href="/reports/new"><ArrowLeft size={16} aria-hidden="true" />返回详细报告</Link>
        <header className="report-workspace__header">
          <div>
            <p className="eyebrow">{report.assessmentType === 'paper1' ? 'Paper 1 文本分析' : 'Paper 2 比较论文'} · {report.level} · 2021 版评分细则 · AI 非官方评估</p>
            <h1>{title}</h1>
          </div>
          <div className="report-workspace__actions report-actions">
            {sample ? (
              <>
                <Link className="button button-secondary" href="/chat">免费答疑</Link>
                <Link className="button button-secondary" href="/reports/new">机构试点详细批改</Link>
              </>
            ) : <Link className="button button-secondary" href={`/chat?report=${reportId}`}>针对此报告提问</Link>}
            <Button variant="secondary" onClick={() => window.print()}>导出 PDF</Button>
          </div>
        </header>
        <div className="report-workspace__toolbar">
          {report.assessmentType === 'paper1' && report.level === 'HL' && report.responses.length > 1 ? (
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
          ) : <span />}
          {locateOrigin ? (
            <button
              type="button"
              className="report-workspace__return"
              onClick={returnFromLocate}
            ><ArrowLeft size={16} aria-hidden="true" />返回批注/建议</button>
          ) : null}
          <div className="report-workspace__mobile-view" role="group" aria-label="报告视图">
            {isPaper1 ? <button type="button" aria-pressed={mobileView === 'source'} onClick={() => changeMobileView('source')}>原文</button> : null}
            <button type="button" aria-pressed={mobileView === 'essay'} onClick={() => changeMobileView('essay')}>学生稿</button>
            <button type="button" aria-pressed={mobileView === 'feedback'} onClick={() => changeMobileView('feedback')}>反馈</button>
          </div>
        </div>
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
        <div className="report-workspace__grid" data-mobile-view={mobileView}>
          {isPaper1 ? (
            <SourcePanel
              report={report}
              input={gradingInput}
              model={model}
              selectedAnchorId={selectedAnchorId}
              onAnchorActivate={(anchor) => activateAnchor(anchor, 'source')}
            />
          ) : null}
          <EssayPanel
            report={report}
            model={model}
            selectedAnchorId={selectedAnchorId}
            onAnchorActivate={(anchor) => activateAnchor(anchor, 'essay')}
          />
          <FeedbackPanel
            key={model.response.responseIndex}
            report={report}
            model={model}
            activeTab={activeTab}
            selectedAnchorId={selectedAnchorId}
            selectedDestination={navigation?.destination ?? null}
            revisionId={revisionId}
            sample={sample}
            onTabChange={changeTab}
            onAnchorActivate={(anchor, target) => activateAnchor(anchor, 'feedback', target)}
            onCitation={setCitation}
          />
        </div>
        {!sample && isPaper1 ? (
          <ReflectionPanel
            key={reportId}
            reportId={reportId}
            responseIndex={activeResponse}
            anchor={reflectionAnchor}
            available={reflectionAvailable}
            initialTurns={reflectionTurns}
          />
        ) : null}
        {sample ? null : <RevisionHistory reportId={reportId} totalScore={report.totalScore} history={history} previousReportId={comparison?.previousReportId} />}
      </div>
      <ReportPrintContent report={report} input={gradingInput} title={title} />
      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />
    </div>
  );
}
