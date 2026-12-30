import { splitEssayParagraphs } from '@/lib/grading/evidence';
import type { CriterionReport, GradingInput, GradingReport } from '@/lib/grading/schema';
import { criterionTitles } from '@/lib/grading/criteria';

export type FeedbackTab = 'overview' | 'annotations' | 'suggestions';

export interface AnchorTarget {
  paragraph: number;
  start: number | null;
  end: number | null;
}

interface AnchorBase {
  id: string;
  responseIndex: number;
  itemIndex: number;
  target: AnchorTarget | null;
  sourceTarget: AnchorTarget | null;
}

export interface EvidenceAnchor extends AnchorBase {
  kind: 'evidence';
  displayIndex: number;
  criterion: CriterionReport;
}

export interface SuggestionAnchor extends AnchorBase {
  kind: 'suggestion';
  displayIndex: number;
  suggestion: GradingReport['suggestions'][number];
}

export type ReportAnchor = EvidenceAnchor | SuggestionAnchor;

export type AnnotationKind = 'strength' | 'issue';

export interface WorkspaceAnnotation {
  id: string;
  responseIndex: number;
  itemIndex: number;
  displayIndex: number;
  kind: AnnotationKind;
  title: string;
  comment: string;
  action: string;
  criterion?: CriterionReport['criterion'];
  target: AnchorTarget;
  fromModel: boolean;
}

export interface WorkspaceParagraph {
  number: number;
  text: string;
  anchors: ReportAnchor[];
}

export interface WorkspaceResponse {
  response: GradingReport['responses'][number];
  paragraphs: WorkspaceParagraph[];
  sourceParagraphs: WorkspaceParagraph[];
  evidence: EvidenceAnchor[];
  suggestions: SuggestionAnchor[];
  annotations: WorkspaceAnnotation[];
}

export function getResponseContent(input: GradingInput | null, responseIndex: number): string | null {
  if (!input) return null;
  if (input.assessmentType === 'paper1') return input.responses[responseIndex]?.content ?? null;
  return responseIndex === 0 ? input.content : null;
}

function evidenceTarget(
  paragraphs: WorkspaceParagraph[],
  evidence: { paragraph: number; excerpt: string } | undefined,
): AnchorTarget | null {
  if (!evidence) return null;
  const { paragraph, excerpt } = evidence;
  const text = paragraphs[paragraph - 1]?.text;
  if (text === undefined) return null;
  const start = excerpt ? text.indexOf(excerpt) : -1;
  return {
    paragraph,
    start: start >= 0 ? start : null,
    end: start >= 0 ? start + excerpt.length : null,
  };
}

function compareAnchors(first: ReportAnchor, second: ReportAnchor): number {
  if (first.kind !== second.kind) return first.kind === 'evidence' ? -1 : 1;
  if (first.kind === 'evidence' && second.kind === 'evidence') {
    return first.criterion.criterion.localeCompare(second.criterion.criterion) || first.itemIndex - second.itemIndex;
  }
  return first.itemIndex - second.itemIndex;
}

function locateAnnotationTarget(paragraphs: WorkspaceParagraph[], paragraph: number, excerpt: string): AnchorTarget | null {
  const direct = evidenceTarget(paragraphs, { paragraph, excerpt });
  if (direct && direct.start !== null && direct.end !== null) return direct;
  const trimmed = excerpt.trim();
  if (!trimmed) return null;
  for (const item of paragraphs) {
    const start = item.text.indexOf(trimmed);
    if (start >= 0) return { paragraph: item.number, start, end: start + trimmed.length };
  }
  return null;
}

function buildAnnotations(
  report: GradingReport,
  response: GradingReport['responses'][number],
  responseIndex: number,
  paragraphs: WorkspaceParagraph[],
): WorkspaceAnnotation[] {
  type Draft = Omit<WorkspaceAnnotation, 'displayIndex' | 'responseIndex'>;
  const drafts: Draft[] = [];

  if (response.annotations?.length) {
    response.annotations.forEach((annotation, itemIndex) => {
      const target = locateAnnotationTarget(paragraphs, annotation.paragraph, annotation.excerpt);
      if (!target || target.start === null || target.end === null) return;
      drafts.push({
        id: `annotation:${responseIndex}:${itemIndex}`,
        itemIndex,
        kind: annotation.kind,
        title: annotation.title,
        comment: annotation.comment,
        action: annotation.action ?? '',
        criterion: annotation.criterion,
        target,
        fromModel: true,
      });
    });
  } else {
    // 旧报告降级：用四项评分标准在作文中的引证各生成一条批注；亮点/问题按得分率判断。
    response.criteria.forEach((criterion, itemIndex) => {
      const target = locateAnnotationTarget(paragraphs, criterion.essayEvidence.paragraph, criterion.essayEvidence.excerpt);
      if (!target || target.start === null || target.end === null) return;
      const kind: AnnotationKind = criterion.score / criterion.maxScore >= 0.8 ? 'strength' : 'issue';
      const matchedSuggestion = report.suggestions.find((suggestion) => (
        suggestion.responseIndex === responseIndex
        && suggestion.essayEvidence?.excerpt === criterion.essayEvidence.excerpt
      )) ?? (kind === 'issue'
        ? report.suggestions.find((suggestion) => (
          suggestion.responseIndex === responseIndex
          && suggestion.paragraph === criterion.essayEvidence.paragraph
        ))
        : undefined);
      const action = kind === 'strength'
        ? criterion.strengths.length
          ? `继续保持：${criterion.strengths.join('；')}`
          : `继续保持：${criterion.reason}`
        : criterion.improvement ?? matchedSuggestion?.action ?? report.nextTime;
      drafts.push({
        id: `annotation:${responseIndex}:derived:${criterion.criterion}:${itemIndex}`,
        itemIndex,
        kind,
        title: criterionTitles[criterion.criterion],
        comment: criterion.reason,
        action,
        criterion: criterion.criterion,
        target,
        fromModel: false,
      });
    });
    // 旧报告里未与四项标准引证重合的修改建议，也补成问题批注。
    const criterionExcerpts = new Set(response.criteria.map((criterion) => criterion.essayEvidence.excerpt));
    report.suggestions.forEach((suggestion, suggestionIndex) => {
      if (suggestion.responseIndex !== responseIndex) return;
      if (!suggestion.essayEvidence || criterionExcerpts.has(suggestion.essayEvidence.excerpt)) return;
      const target = locateAnnotationTarget(paragraphs, suggestion.paragraph, suggestion.essayEvidence.excerpt);
      if (!target || target.start === null || target.end === null) return;
      drafts.push({
        id: `annotation:${responseIndex}:suggestion:${suggestionIndex}`,
        itemIndex: suggestionIndex,
        kind: 'issue',
        title: suggestion.problem,
        comment: suggestion.problem,
        action: suggestion.action,
        target,
        fromModel: false,
      });
    });
  }

  return drafts
    .sort((first, second) => (
      first.target.paragraph - second.target.paragraph
      || (first.target.start ?? 0) - (second.target.start ?? 0)
      || first.itemIndex - second.itemIndex
    ))
    .map((item, displayIndex) => ({ ...item, responseIndex, displayIndex }));
}

export function buildWorkspaceResponse(
  report: GradingReport,
  input: GradingInput | null,
  responseIndex: number,
): WorkspaceResponse {
  const response = report.responses.find((item) => item.responseIndex === responseIndex);
  if (!response) throw new RangeError(`报告应答 ${responseIndex} 不存在`);

  const content = getResponseContent(input, responseIndex);
  const sourceContent = input?.assessmentType === 'paper1'
    ? input.responses[responseIndex]?.sourceText ?? null
    : null;
  const paragraphs: WorkspaceParagraph[] = splitEssayParagraphs(content ?? '').map((text, index) => ({
    number: index + 1,
    text,
    anchors: [],
  }));
  const sourceParagraphs: WorkspaceParagraph[] = splitEssayParagraphs(sourceContent ?? '').map((text, index) => ({
    number: index + 1,
    text,
    anchors: [],
  }));

  const evidence = response.criteria.map((criterion, itemIndex): EvidenceAnchor => ({
    id: `evidence:${responseIndex}:${criterion.criterion}:${itemIndex}`,
    kind: 'evidence',
    responseIndex,
    itemIndex,
    displayIndex: itemIndex,
    criterion,
    target: evidenceTarget(paragraphs, criterion.essayEvidence),
    sourceTarget: evidenceTarget(sourceParagraphs, criterion.sourceEvidence),
  })).sort((first, second) => (
    first.criterion.essayEvidence.paragraph - second.criterion.essayEvidence.paragraph
    || first.itemIndex - second.itemIndex
  )).map((anchor, displayIndex) => ({ ...anchor, displayIndex }));

  const suggestions = report.suggestions
    .map((suggestion, itemIndex) => ({ suggestion, itemIndex }))
    .filter(({ suggestion }) => suggestion.responseIndex === responseIndex)
    .map(({ suggestion, itemIndex }, displayIndex): SuggestionAnchor => {
      const target = suggestion.essayEvidence
        ? evidenceTarget(paragraphs, suggestion.essayEvidence)
        : paragraphs[suggestion.paragraph - 1]
          ? { paragraph: suggestion.paragraph, start: null, end: null }
          : null;
      return {
        id: `suggestion:${responseIndex}:${itemIndex}`,
        kind: 'suggestion',
        responseIndex,
        itemIndex,
        displayIndex,
        suggestion,
        target,
        sourceTarget: evidenceTarget(sourceParagraphs, suggestion.sourceEvidence),
      };
    });

  for (const anchor of [...evidence, ...suggestions]) {
    if (anchor.target) paragraphs[anchor.target.paragraph - 1].anchors.push(anchor);
    if (anchor.sourceTarget) sourceParagraphs[anchor.sourceTarget.paragraph - 1].anchors.push(anchor);
  }
  for (const paragraph of [...paragraphs, ...sourceParagraphs]) paragraph.anchors.sort(compareAnchors);

  const annotations = buildAnnotations(report, response, responseIndex, paragraphs);

  return { response, paragraphs, sourceParagraphs, evidence, suggestions, annotations };
}
