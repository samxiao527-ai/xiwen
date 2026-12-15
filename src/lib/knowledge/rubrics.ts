import data from '../../../knowledge/official/language-literature-2021-rubrics.json';
import { GUIDE_VERSION, type AssessmentType, type Course, type Level } from '@/lib/domain';
import type { KnowledgeChunk, RubricDefinition } from './types';

const definitions = data.rubrics as RubricDefinition[];

export function getLockedRubric(
  course: Course,
  guideVersion: string,
  assessmentType: AssessmentType,
  level: Level,
): RubricDefinition[] {
  const matches = definitions.filter((definition) =>
    definition.course === course &&
    definition.guideVersion === guideVersion &&
    definition.assessmentType === assessmentType &&
    (definition.level === 'both' || definition.level === level),
  );

  if (matches.length !== 4) {
    throw new Error(`未锁定评分标准：${course}/${guideVersion}/${assessmentType}/${level}`);
  }

  return matches;
}

export function getLockedRubricChunks(assessmentType: AssessmentType): KnowledgeChunk[] {
  return getLockedRubric('language_literature', GUIDE_VERSION, assessmentType, 'SL').map((rubric) => ({
    id: `rubric-2021-${assessmentType}-${rubric.criterion}`,
    sourceId: 'official-langlit-2021',
    text: [rubric.title, ...rubric.questions, ...rubric.descriptors.map((item) => `${item.minScore}–${item.maxScore} 分：${item.text}`)].join('\n'),
    pageStart: Math.min(...rubric.descriptors.map((item) => item.pageStart)),
    pageEnd: Math.max(...rubric.descriptors.map((item) => item.pageEnd)),
    chapter: `${assessmentType === 'paper1' ? '试卷一' : '试卷二'}·标准 ${rubric.criterion}`,
    tags: ['官方评分标准', '锁定'],
    kind: 'official_rubric',
    assessmentType,
    criterion: rubric.criterion,
    guideVersion: GUIDE_VERSION,
    active: true,
  }));
}
