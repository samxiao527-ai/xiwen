import { GUIDE_VERSION, type AssessmentType, type Level } from '@/lib/domain';
import { toSafeCitation } from './citations';
import { getLockedRubric } from './rubrics';
import type { Citation, KnowledgeChunk, RubricDefinition } from './types';

interface SyllabusFactAnswer {
  claims: Array<{ text: string; citations: Citation[] }>;
}

export class SyllabusFactUnavailableError extends Error {
  constructor() {
    super('缺少所需的官方评分标准出处');
    this.name = 'SyllabusFactUnavailableError';
  }
}

export function getSyllabusAssessmentType(question: string): AssessmentType | null {
  if (/paper\s*2|试卷二/i.test(question)) return 'paper2';
  if (/paper\s*1|试卷一/i.test(question)) return 'paper1';
  return null;
}

export function isSyllabusQuestion(question: string): boolean {
  return /考纲|大纲|criterion|标准\s*[ABCD]|评分标准|满分|几分|分值|总分|第几页|页码/i.test(question);
}

function criterionFrom(question: string): RubricDefinition['criterion'] | null {
  const match = /criterion\s*([A-D])|标准\s*([A-D])/i.exec(question);
  return (match?.[1] ?? match?.[2]?.toUpperCase() ?? null) as RubricDefinition['criterion'] | null;
}

function levelFrom(question: string): Level | null {
  if (/\bHL\b/i.test(question)) return 'HL';
  if (/\bSL\b/i.test(question)) return 'SL';
  return null;
}

function pageRange(chunks: KnowledgeChunk[]): string {
  const start = Math.min(...chunks.map((chunk) => chunk.pageStart));
  const end = Math.max(...chunks.map((chunk) => chunk.pageEnd));
  return start === end ? String(start) : `${start}–${end}`;
}

function sourceChunks(
  chunks: KnowledgeChunk[],
  assessmentType: AssessmentType,
  criteria: Array<RubricDefinition['criterion']>,
): KnowledgeChunk[] {
  const selected = criteria.map((criterion) => chunks.find((chunk) =>
    chunk.active &&
    chunk.kind === 'official_rubric' &&
    chunk.guideVersion === GUIDE_VERSION &&
    chunk.assessmentType === assessmentType &&
    chunk.criterion === criterion,
  ));
  if (selected.some((chunk) => !chunk)) throw new SyllabusFactUnavailableError();
  return selected as KnowledgeChunk[];
}

function answer(text: string, chunks: KnowledgeChunk[]): SyllabusFactAnswer {
  return {
    claims: [{
      text: `${text}出处：官方指南第 ${pageRange(chunks)} 页。`,
      citations: chunks.map(toSafeCitation),
    }],
  };
}

export function getSyllabusFactAnswer(question: string, chunks: KnowledgeChunk[]): SyllabusFactAnswer | null {
  const assessmentType = getSyllabusAssessmentType(question);
  if (!assessmentType) return null;
  const rubrics = getLockedRubric('language_literature', GUIDE_VERSION, assessmentType, 'SL');
  const criterion = criterionFrom(question);
  const rubric = criterion ? rubrics.find((item) => item.criterion === criterion) : null;
  const paper = assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2';
  const label = criterion ? `${paper} Criterion ${criterion}` : paper;

  if (rubric && criterion) {
    const citations = sourceChunks(chunks, assessmentType, [criterion]);
    const range = /(\d+)\s*[–—-]\s*(\d+)\s*分/.exec(question);
    if (range && /要求|描述|分档/.test(question)) {
      const descriptor = rubric.descriptors.find((item) => item.minScore === Number(range[1]) && item.maxScore === Number(range[2]));
      if (!descriptor) return null;
      return answer(`${label} 的 ${range[1]}–${range[2]} 分档要求是：“${descriptor.text}”`, citations);
    }
    if (/第几页|页码|哪一页/.test(question)) {
      return answer(`${label}“${rubric.title}”位于官方指南第 ${pageRange(citations)} 页。`, citations);
    }
    if (/满分|几分|分值/.test(question)) {
      const total = assessmentType === 'paper2' ? 'Paper 2 共四项标准，总分 30 分。' : '';
      return answer(`${label} 是“${rubric.title}”，满分 ${rubric.maxScore} 分。${total}`, citations);
    }
    if (/名称|是什么|叫什么/.test(question)) {
      return answer(`${label} 的名称是“${rubric.title}”。`, citations);
    }
    return null;
  }

  const allCriteria = rubrics.map((item) => item.criterion);
  const citations = sourceChunks(chunks, assessmentType, allCriteria);
  if (/几项|多少项|数量/.test(question)) {
    const totalNote = assessmentType === 'paper2' ? 'Paper 2 总分为 30 分。' : 'Paper 1 每篇应答总分为 20 分。';
    return answer(`${paper} 共四项评分标准（A/B/C/D）。${totalNote}`, citations);
  }
  if (assessmentType === 'paper1' && /每篇/.test(question) && /满分|总分|几分|分值/.test(question)) {
    return answer('Paper 1 每篇应答满分为 20 分；HL 的两篇应答分别计分。', citations);
  }
  if (/总分/.test(question)) {
    if (assessmentType === 'paper2') return answer('Paper 2 共四项标准，总分为 30 分。', citations);
    const level = levelFrom(question);
    if (level === 'HL') return answer('HL Paper 1 包含两篇应答，每篇满分 20 分，两篇合计总分 40 分。', citations);
    if (level === 'SL') return answer('SL Paper 1 包含一篇应答，四项标准各 5 分，总分为 20 分。', citations);
    return answer('Paper 1 每篇应答总分 20 分；SL 一篇合计 20 分，HL 两篇合计 40 分。', citations);
  }
  return null;
}
