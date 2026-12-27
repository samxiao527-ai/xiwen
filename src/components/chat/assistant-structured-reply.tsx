'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { AssistantMarkdown } from './assistant-markdown';
import { useSegmentedReveal } from '@/hooks/use-segmented-reveal';
import {
  qaPresentationTexts,
  shouldCollapseQaPresentation,
  type QaPresentation,
} from '@/lib/qa/presentation';

interface SegmentLayout {
  keyPointIndices: number[];
  sectionBlockIndices: number[][];
}

/**
 * 显式结构化的答疑回复：顶部结论摘要 + 按需要点 + 分节正文。
 * 内容较长且不止一节时，默认只展开第一节，其余分节折叠可点击展开；短回答与只有一节的回答默认全部展开。
 */
export function AssistantStructuredReply({ presentation, animate }: { presentation: QaPresentation; animate: boolean }) {
  const texts = useMemo(() => qaPresentationTexts(presentation), [presentation]);
  const layout = useMemo<SegmentLayout>(() => {
    let cursor = 1;
    const keyPointIndices = presentation.keyPoints.map(() => cursor++);
    const sectionBlockIndices = presentation.sections.map((section) => section.blocks.map(() => cursor++));
    return { keyPointIndices, sectionBlockIndices };
  }, [presentation]);
  const autoCollapse = useMemo(() => shouldCollapseQaPresentation(presentation), [presentation]);
  const [overrides, setOverrides] = useState<Record<number, boolean>>({});
  const isOpen = (index: number) => overrides[index] ?? (!autoCollapse || index === 0);
  const baseId = useId();
  const { displayed, streaming } = useSegmentedReveal({ texts, enabled: animate });

  const shown = (index: number) => displayed[index] ?? '';
  let activeIndex = -1;
  if (streaming) {
    for (let index = 0; index < texts.length; index += 1) {
      const text = shown(index);
      if (text.length === 0) break;
      if (text.length < texts[index].length) {
        activeIndex = index;
        break;
      }
    }
  }

  const summaryText = shown(0);

  return (
    <div className={`assistant-content assistant-structured${streaming ? ' is-revealing' : ''}`}>
      {summaryText ? (
        <div className="answer-brief">
          <p className="answer-brief__label">结论</p>
          <AssistantMarkdown content={summaryText} streaming={activeIndex === 0} />
          {presentation.keyPoints.length > 0 ? (
            <ul className="answer-keypoints">
              {presentation.keyPoints.map((point, pointIndex) => {
                const segmentIndex = layout.keyPointIndices[pointIndex];
                const text = shown(segmentIndex);
                if (!text) return null;
                return (
                  <li key={pointIndex}>
                    <AssistantMarkdown content={text} streaming={activeIndex === segmentIndex} />
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      {presentation.sections.map((section, sectionIndex) => {
        const segmentIndices = layout.sectionBlockIndices[sectionIndex];
        const blockTexts = segmentIndices.map((segmentIndex) => shown(segmentIndex));
        if (!blockTexts.some((text) => text.length > 0)) return null;
        const open = isOpen(sectionIndex);
        const activeHere = segmentIndices.includes(activeIndex);
        const panelId = `${baseId}-section-${sectionIndex}`;
        return (
          <section key={sectionIndex} className={`answer-section${open ? ' is-open' : ''}`}>
            <h3 className="answer-section__heading">
              <button
                type="button"
                className="answer-section__toggle"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOverrides((current) => ({ ...current, [sectionIndex]: !open }))}
              >
                <span className="answer-section__title">{section.heading}</span>
                {streaming && activeHere && !open ? <span className="answer-section__live" aria-hidden="true" /> : null}
                <ChevronDown size={16} className="answer-section__chevron" aria-hidden="true" />
              </button>
            </h3>
            <div id={panelId} className="answer-section__panel" hidden={!open}>
              <div className="answer-section__blocks">
                {section.blocks.map((block, blockIndex) => {
                  const segmentIndex = segmentIndices[blockIndex];
                  const text = blockTexts[blockIndex];
                  if (!text) return null;
                  return (
                    <AssistantMarkdown
                      key={blockIndex}
                      content={text}
                      streaming={activeIndex === segmentIndex}
                    />
                  );
                })}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
