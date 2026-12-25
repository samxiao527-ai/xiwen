import { splitEssayParagraphs } from '@/lib/grading/evidence';
import type { CriterionReport, GradingInput, GradingReport } from '@/lib/grading/schema';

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

  return { response, paragraphs, sourceParagraphs, evidence, suggestions };
}
