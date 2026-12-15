export type Course = 'language_literature' | 'literature';
export type Level = 'SL' | 'HL';
export type AssessmentType = 'paper1' | 'paper2';

export const ACTIVE_COURSE: Course = 'language_literature';
export const GUIDE_VERSION = 'language-literature-2021';

export function isCourseActive(course: Course): boolean {
  return course === ACTIVE_COURSE;
}

export function expectedPaper1Responses(level: Level): 1 | 2 {
  return level === 'HL' ? 2 : 1;
}

export function reportMaxScore(assessmentType: AssessmentType, level: Level): 20 | 30 | 40 {
  if (assessmentType === 'paper2') return 30;
  return level === 'HL' ? 40 : 20;
}
