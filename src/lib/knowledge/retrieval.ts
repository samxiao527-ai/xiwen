import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { embed } from 'ai';
import type { AssessmentType } from '@/lib/domain';
import { getSupabaseAdminEnv } from '@/lib/supabase/env';
import { getEmbeddingDimensions, getEmbeddingModel } from './embeddings';
import type { KnowledgeChunk } from './types';

interface MatchInput {
  embedding: number[];
  matchCount: number;
  kind?: 'official_rubric' | 'official_guide' | 'textbook' | 'sample';
  assessmentType?: AssessmentType;
  threshold?: number;
}

interface KnowledgeChunkRow {
  id: string;
  source_id: string;
  text: string;
  page_start: number;
  page_end: number;
  chapter: string;
  tags: string[];
  kind: KnowledgeChunk['kind'];
  assessment_type: AssessmentType | null;
  criterion: KnowledgeChunk['criterion'] | null;
  guide_version: string | null;
  active: boolean;
  similarity: number;
}

export async function matchKnowledgeChunks(
  input: MatchInput,
  client: SupabaseClient,
): Promise<KnowledgeChunk[]> {
  const { data, error } = await client.rpc('match_knowledge_chunks', {
    query_embedding: input.embedding,
    match_count: input.matchCount,
    match_threshold: input.threshold ?? 0.3,
    filter_kind: input.kind ?? null,
    filter_assessment: input.assessmentType ?? null,
  });
  if (error) throw new Error(`知识库检索失败：${error.message}`);
  return ((data ?? []) as KnowledgeChunkRow[]).map((row) => ({
    id: row.id,
    sourceId: row.source_id,
    text: row.text,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    chapter: row.chapter,
    tags: row.tags,
    kind: row.kind,
    assessmentType: row.assessment_type ?? undefined,
    criterion: row.criterion ?? undefined,
    guideVersion: row.guide_version ?? undefined,
    active: row.active,
    similarity: Number(row.similarity),
  }));
}

async function embedWithRetry(value: string, attempts = 3): Promise<number[]> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const { embedding } = await embed({
        model: getEmbeddingModel(),
        value,
        dimensions: getEmbeddingDimensions(),
      });
      return embedding;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        const delay = 500 * 2 ** attempt;
        console.warn(`[knowledge] embedding 失败，${delay}ms 后重试 (${attempt + 1}/${attempts})`, error);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw new Error(`embedding 服务连续 ${attempts} 次失败：${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

export async function fetchRubricChunks(assessmentType: AssessmentType): Promise<KnowledgeChunk[]> {
  const client = getSupabaseAdmin();
  const { data, error } = await client
    .from('knowledge_chunks')
    .select('*')
    .eq('active', true)
    .eq('kind', 'official_rubric')
    .eq('assessment_type', assessmentType);
  if (error) throw new Error(`评分标准读取失败：${error.message}`);
  return ((data ?? []) as KnowledgeChunkRow[]).map((row) => ({
    id: row.id,
    sourceId: row.source_id,
    text: row.text,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    chapter: row.chapter,
    tags: row.tags,
    kind: row.kind,
    assessmentType: row.assessment_type ?? undefined,
    criterion: row.criterion ?? undefined,
    guideVersion: row.guide_version ?? undefined,
    active: row.active,
  }));
}

export async function retrieveKnowledge(input: {
  query: string;
  assessmentType?: AssessmentType;
  limit: number;
  sampleLimit?: number;
  threshold?: number;
  logQuery?: string;
}): Promise<{ knowledge: KnowledgeChunk[]; samples: KnowledgeChunk[] }> {
  let embedding: number[] | null = null;
  try {
    embedding = await embedWithRetry(input.query);
  } catch (error) {
    // embedding 服务不可用（欠费、超时等）不拖垮整个批改／答疑：
    // 降级为直接读取官方评分标准（无需向量检索），并跳过语义样本。
    console.warn('[knowledge] embedding 不可用，降级为直接读取评分标准', error instanceof Error ? error.message : error);
    if (!input.assessmentType) return { knowledge: [], samples: [] };
    try {
      const rubrics = await fetchRubricChunks(input.assessmentType);
      return { knowledge: rubrics.slice(0, input.limit), samples: [] };
    } catch (rubricError) {
      console.warn('[knowledge] 评分标准降级读取也失败', rubricError instanceof Error ? rubricError.message : rubricError);
      return { knowledge: [], samples: [] };
    }
  }
  const client = getSupabaseAdmin();
  const base = {
    embedding,
    assessmentType: input.assessmentType,
    threshold: input.threshold,
  };
  const sampleLimit = input.sampleLimit ?? 3;
  const [rubrics, official, textbook, samples] = await Promise.all([
    matchKnowledgeChunks({ ...base, matchCount: input.limit, kind: 'official_rubric' }, client),
    matchKnowledgeChunks({ ...base, matchCount: input.limit, kind: 'official_guide' }, client),
    matchKnowledgeChunks({ ...base, matchCount: input.limit, kind: 'textbook' }, client),
    sampleLimit > 0
      ? matchKnowledgeChunks({ ...base, matchCount: sampleLimit, kind: 'sample' }, client)
      : Promise.resolve([]),
  ]);
  const knowledge = [...rubrics, ...official, ...textbook]
    .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0))
    .slice(0, input.limit);
  if (knowledge.length === 0) {
    console.warn('[knowledge] 检索空结果', {
      query: input.logQuery ?? '[用户查询已省略]',
      queryLength: input.query.length,
      threshold: input.threshold ?? 0.3,
      assessmentType: input.assessmentType ?? null,
    });
  }
  return { knowledge, samples };
}

function getSupabaseAdmin(): SupabaseClient {
  const { url, serviceRoleKey } = getSupabaseAdminEnv();
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
