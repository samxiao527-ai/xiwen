import type { AssessmentType, Course, Level } from '@/lib/domain';

export type KnowledgeKind = 'official_rubric' | 'official_guide' | 'textbook' | 'sample';

export interface RubricDescriptor {
  minScore: number;
  maxScore: number;
  text: string;
  pageStart: number;
  pageEnd: number;
}

export interface RubricDefinition {
  course: Course;
  guideVersion: string;
  assessmentType: AssessmentType;
  level: Level | 'both';
  criterion: 'A' | 'B' | 'C' | 'D';
  title: string;
  maxScore: number;
  questions: string[];
  descriptors: RubricDescriptor[];
}

export interface KnowledgeChunk {
  id: string;
  sourceId: string;
  text: string;
  pageStart: number;
  pageEnd: number;
  chapter: string;
  tags: string[];
  kind: KnowledgeKind;
  assessmentType?: AssessmentType;
  criterion?: 'A' | 'B' | 'C' | 'D';
  guideVersion?: string;
  active: boolean;
  similarity?: number;
}

export interface Citation {
  chunkId: string;
  sourceId: string;
  title: string;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
  kind: KnowledgeKind;
}
