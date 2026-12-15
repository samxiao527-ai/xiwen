'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Citation } from '@/lib/knowledge/types';
import { buildWorkspaceResponse, type FeedbackTab, type ReportAnchor } from '@/lib/grading/report-workspace';
import { Button } from '@/components/ui/button';
import { CitationDrawer } from '@/components/citation-drawer';
import { RevisionHistory } from '@/components/revision-history';
import type { LongitudinalReportViewProps } from '@/components/longitudinal-report-view';
import type { GradingInput } from '@/lib/grading/schema';
import { EssayPanel } from './essay-panel';
import { FeedbackPanel } from './feedback-panel';
import { ReportPrintContent } from './report-print-content';

type MobileView = 'essay' | 'feedback';
type NavigationRequest = { anchorId: string; destination: MobileView; requestId: number };

export function ReportWorkspace({ report, reportId, title, history, revisionId, sample = false, gradingInput }: LongitudinalReportViewProps & { gradingInput: GradingInput | null }) {
  const [activeResponse, setActiveResponse] = useState(0);
  const [activeTab, setActiveTab] = useState<FeedbackTab>('overview');
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<MobileView>('feedback');
  const [citation, setCitation] = useState<Citation | null>(null);
  const [navigation, setNavigation] = useState<NavigationRequest | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigationId = useRef(0);
  const model = useMemo(
    () => buildWorkspaceResponse(report, gradingInput, activeResponse),
    [report, gradingInput, activeResponse],
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelector<HTMLElement>('.report-workspace__essay-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
    root.querySelector<HTMLElement>('.report-workspace__feedback-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeResponse]);

  useEffect(() => {
    if (!navigation) return;
    const frame = window.requestAnimationFrame(() => {
      const root = rootRef.current;
      const selector = navigation.destination === 'feedback' ? 'data-feedback-anchor' : 'data-origin-anchor';
      const target = root?.querySelector<HTMLElement>(`[${selector}="${navigation.anchorId}"]`);
      if (!target) return;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
      target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [navigation]);

  function activateAnchor(anchor: ReportAnchor, source: MobileView) {
    if (!anchor.target) return;
    if (selectedAnchorId === anchor.id) {
      setSelectedAnchorId(null);
      setNavigation(null);
      return;
    }
    const destination: MobileView = source === 'essay' ? 'feedback' : 'essay';
    if (source === 'essay') setActiveTab(anchor.kind === 'evidence' ? 'annotations' : 'suggestions');
    setMobileView(destination);
    setSelectedAnchorId(anchor.id);
    navigationId.current += 1;
    setNavigation({ anchorId: anchor.id, destination, requestId: navigationId.current });
  }

  function changeTab(tab: FeedbackTab) {
    setActiveTab(tab);
    setSelectedAnchorId(null);
    setNavigation(null);
  }

  function changeResponse(responseIndex: number) {
    setActiveResponse(responseIndex);
    setSelectedAnchorId(null);
    setNavigation(null);
  }

  return (
    <div className="report-workspace" ref={rootRef}>
      <div className="report-workspace__screen">
        <Link className="report-back no-print" href="/reports/new"><ArrowLeft size={16} aria-hidden="true" />返回详细报告</Link>
        <header className="report-workspace__header">
          <div>
            <p className="eyebrow">{report.assessmentType === 'paper1' ? 'Paper 1 文本分析' : 'Paper 2 比较论文'} · {report.level} · 2021 锁定考纲</p>
            <h1>{title}</h1>
          </div>
          <div className="report-workspace__actions report-actions">
            {sample ? (
              <Link className="button button-secondary" href="/reports/new">登录后批改我的作文</Link>
            ) : <Link className="button button-secondary" href={`/chat?report=${reportId}`}>针对此报告提问</Link>}
            <Button onClick={() => window.print()}>导出 PDF</Button>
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
          <div className="report-workspace__mobile-view" role="group" aria-label="报告视图">
            <button type="button" aria-pressed={mobileView === 'essay'} onClick={() => setMobileView('essay')}>原文</button>
            <button type="button" aria-pressed={mobileView === 'feedback'} onClick={() => setMobileView('feedback')}>反馈</button>
          </div>
        </div>
        <div className="report-workspace__grid" data-mobile-view={mobileView}>
          <EssayPanel
            report={report}
            input={gradingInput}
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
            revisionId={revisionId}
            sample={sample}
            onTabChange={changeTab}
            onAnchorActivate={(anchor) => activateAnchor(anchor, 'feedback')}
            onCitation={setCitation}
          />
        </div>
        {sample ? null : <RevisionHistory reportId={reportId} totalScore={report.totalScore} history={history} />}
      </div>
      <ReportPrintContent report={report} input={gradingInput} title={title} />
      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />
    </div>
  );
}
