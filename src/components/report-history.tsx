'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { FileText, PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-react';
import type { ReportSummary } from '@/lib/grading/report-list';
import { MobileHistoryRail, useProductHistory } from './product-history';

const statusLabels: Record<ReportSummary['status'], string> = {
  complete: '已完成',
  pending: '生成中',
  failed: '生成失败',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
}

function ReportList({ reports, activeId, onOpen }: { reports: ReportSummary[]; activeId?: string; onOpen?: () => void }) {
  if (reports.length === 0) {
    return <div className="sidebar-empty"><FileText size={20} aria-hidden="true" /><p>还没有历史报告</p><span>提交一篇作文后，详细报告会保存在这里。</span></div>;
  }
  return (
    <ol className="report-history-list">
      {reports.map((report) => (
        <li key={report.id}>
          <Link
            className="report-history-item"
            href={`/reports/${report.id}`}
            aria-current={report.id === activeId ? 'page' : undefined}
            onClick={onOpen}
          >
            <span className="report-history-item__title">{report.title}</span>
            <span className="report-history-item__meta">{report.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} · {report.level} · {formatDate(report.createdAt)}</span>
            <span className={`report-history-item__status is-${report.status}`}>{statusLabels[report.status]}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function ReportHistory({ reports, activeId }: { reports: ReportSummary[]; activeId?: string }) {
  const { open, setOpen, isMobile } = useProductHistory();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const restoreToggleFocus = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isMobile && open && !dialog.open) dialog.showModal();
    if ((!isMobile || !open) && dialog.open) dialog.close();
  }, [isMobile, open]);

  useEffect(() => {
    if (isMobile || !restoreToggleFocus.current) return;
    sidebarRef.current?.querySelector<HTMLButtonElement>('.sidebar-icon-button[aria-expanded]')?.focus();
    restoreToggleFocus.current = false;
  }, [isMobile, open]);

  function setDesktopOpen(nextOpen: boolean) {
    restoreToggleFocus.current = true;
    setOpen(nextOpen);
  }

  return (
    <>
      {!isMobile ? (
        <aside ref={sidebarRef} className={`report-history-sidebar${open ? '' : ' is-collapsed'}`} id="report-history-sidebar" aria-label="历史报告">
          {open ? (
            <>
              <div className="sidebar-heading">
                <Link className="sidebar-new-conversation" href="/reports/new" aria-label="新建详细报告"><Plus size={16} aria-hidden="true" /><span>新报告</span></Link>
                <button type="button" className="sidebar-icon-button" aria-label="收起历史" title="收起历史" aria-expanded="true" onClick={() => setDesktopOpen(false)}><PanelLeftClose size={17} aria-hidden="true" /></button>
              </div>
              <p className="sidebar-section-label">历史报告</p>
              <ReportList reports={reports} activeId={activeId} />
            </>
          ) : (
            <div className="sidebar-collapsed-actions">
              <button type="button" className="sidebar-icon-button" aria-label="展开历史" title="展开历史" aria-expanded="false" onClick={() => setDesktopOpen(true)}><PanelLeftOpen size={18} aria-hidden="true" /></button>
              <Link className="sidebar-icon-button" href="/reports/new" aria-label="新建详细报告" title="新建详细报告"><Plus size={16} aria-hidden="true" /></Link>
            </div>
          )}
        </aside>
      ) : (
        <>
          <MobileHistoryRail controls="report-history-drawer" open={open}>
            <Link
              className="chat-sidebar-icon-button chat-sidebar-rail-button"
              href="/reports/new"
              aria-label="新建详细报告"
              title="新建详细报告"
              onClick={() => setOpen(false)}
            >
              <Plus size={18} aria-hidden="true" />
            </Link>
          </MobileHistoryRail>
          <dialog
            ref={dialogRef}
            className="conversation-drawer report-history-drawer"
            id="report-history-drawer"
            aria-label="历史报告"
            onClose={() => setOpen(false)}
            onCancel={(event) => { event.preventDefault(); setOpen(false); }}
          >
            <div className="drawer-head">
              <h2>历史报告</h2>
              <button type="button" className="drawer-close" onClick={() => setOpen(false)} autoFocus aria-label="关闭历史报告"><X size={19} aria-hidden="true" /><span>关闭</span></button>
            </div>
            <Link className="button button-secondary report-history-new" href="/reports/new" onClick={() => setOpen(false)}><Plus size={16} aria-hidden="true" />新建详细报告</Link>
            <ReportList reports={reports} activeId={activeId} onOpen={() => setOpen(false)} />
          </dialog>
        </>
      )}
    </>
  );
}
