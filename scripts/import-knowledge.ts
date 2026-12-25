import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { embedMany } from 'ai';
import { chunkOcrPages, classifyPaper1Page, type OcrPage } from '../src/lib/knowledge/chunking';
import { checkEmbeddingBalance, getEmbeddingDimensions, getEmbeddingModel } from '../src/lib/knowledge/embeddings';
import { getLockedRubric } from '../src/lib/knowledge/rubrics';
import type { KnowledgeChunk } from '../src/lib/knowledge/types';
import { assertLocalSupabase, loadProjectEnv, resolveEnvFile } from './env';

// 数据安全：先读 .env.local 取 API key，再用所选环境文件覆写 Supabase 连接值。
// 默认 .env.test（本地 Supabase 127.0.0.1:54321）；可用 --env <name> 或 ENV_FILE 显式选择。
loadProjectEnv();
loadProjectEnv(resolveEnvFile('.env.test'), { overwrite: true });
const skipEmbeddings = process.argv.includes('--skip-embeddings');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
assertLocalSupabase(url);
if (!skipEmbeddings && !process.env.EMBEDDING_API_KEY && !process.env.SILICONFLOW_API_KEY) {
  throw new Error('生成 embedding 需要 SILICONFLOW_API_KEY（或 EMBEDDING_API_KEY）；仅验证文本入库可使用 --skip-embeddings');
}
if (!skipEmbeddings) {
  // embedding 余额/配额预检：缺额或无法确认时报错退出并给出明确原因（SKIP_BALANCE_CHECK 可跳过）。
  const balanceCheck = await checkEmbeddingBalance();
  if (balanceCheck.status === 'insufficient') {
    throw new Error(
      `embedding 余额/配额不足，导入中止：${balanceCheck.reason}。` +
      '请充值 SiliconFlow 余额或更换 SILICONFLOW_API_KEY；如确认风险可控可设 SKIP_BALANCE_CHECK=1 跳过。',
    );
  }
  if (balanceCheck.status === 'unavailable') {
    throw new Error(
      `无法确认 embedding 余额/配额，导入中止：${balanceCheck.reason}。` +
      '请检查网络与 SILICONFLOW_API_KEY；如确认风险可控可设 SKIP_BALANCE_CHECK=1 跳过。',
    );
  }
}

const admin = createClient(url, serviceKey);
const officialPages = await readPages('knowledge/private/official-guide-ocr.json');
const paperPages = await readPages('knowledge/private/paper1-guide-ocr.json');

await upsertSource({
  id: 'official-langlit-2021', title: '语言A：语言与文学指南（2021 年首次评估）', kind: 'official',
  course: 'language_literature', guide_version: 'language-literature-2021', status: 'active',
  rights_status: 'internal_pilot', checksum: '1d1d132a5fb77be7d8e2f0d1ec5344ad41ffb059f16d56e796978092a09c969f',
  metadata: { pages: 107, firstAssessment: 2021, locked: true },
});
await upsertSource({
  id: 'paper1-guide-2025', title: 'IBDP 中文 A 语言与文学试卷一非文学文本分析写作指导', kind: 'textbook',
  course: 'language_literature', guide_version: null, status: 'active', rights_status: 'internal_pilot',
  checksum: '0dd8fd776a411c7c1976e0d6ab5dfcbcd9ba42e987707c7d6fd850277deb168b',
  metadata: { pages: 141, published: '2025-05', samplePages: '88-113' },
});

const officialChunks = chunkOcrPages(officialPages, { sourceId: 'official-langlit-2021', kind: 'official_guide' });
const paperChunks = paperPages.flatMap((page) => {
  const { kind, chapter } = classifyPaper1Page(page.page);
  return chunkOcrPages([page], { sourceId: 'paper1-guide-2025', kind }).map((chunk) => ({
    ...chunk,
    chapter,
    tags: kind === 'sample' ? ['范文', '对比讲解'] : ['Paper 1', '非文学文本分析'],
    assessmentType: 'paper1' as const,
  }));
});
const rubricChunks = (['paper1', 'paper2'] as const).flatMap((assessmentType) =>
  getLockedRubric('language_literature', 'language-literature-2021', assessmentType, 'SL').map((rubric): KnowledgeChunk => ({
    id: `rubric-2021-${assessmentType}-${rubric.criterion}`,
    sourceId: 'official-langlit-2021',
    text: [
      `${assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} Criterion ${rubric.criterion}：${rubric.title}`,
      `满分 ${rubric.maxScore} 分`,
      ...rubric.questions,
      ...rubric.descriptors.map((item) => `${item.minScore}–${item.maxScore} 分：${item.text}`),
    ].join('\n'),
    pageStart: Math.min(...rubric.descriptors.map((item) => item.pageStart)),
    pageEnd: Math.max(...rubric.descriptors.map((item) => item.pageEnd)),
    chapter: `${assessmentType === 'paper1' ? '试卷一' : '试卷二'}·标准 ${rubric.criterion}`,
    tags: ['官方评分标准', '锁定'],
    kind: 'official_rubric',
    assessmentType,
    criterion: rubric.criterion,
    guideVersion: 'language-literature-2021',
    active: true,
  })),
);

const chunks = [...officialChunks, ...rubricChunks, ...paperChunks];
const embeddings = skipEmbeddings ? chunks.map(() => null) : await createEmbeddings(chunks.map((chunk) => chunk.text));
const rows = chunks.map((chunk, index) => ({
  id: chunk.id,
  source_id: chunk.sourceId,
  ordinal: index + 1,
  text: chunk.text,
  page_start: chunk.pageStart,
  page_end: chunk.pageEnd,
  chapter: chunk.chapter,
  tags: chunk.tags,
  kind: chunk.kind,
  assessment_type: chunk.assessmentType ?? null,
  criterion: chunk.criterion ?? null,
  guide_version: chunk.guideVersion ?? null,
  embedding: embeddings[index],
  active: chunk.active,
}));

for (let index = 0; index < rows.length; index += 100) {
  const { error } = await admin.from('knowledge_chunks').upsert(rows.slice(index, index + 100));
  if (error) throw error;
}
console.log(`Imported ${officialPages.length} official pages, ${paperPages.length} guide pages, ${chunks.length} chunks; embeddings=${skipEmbeddings ? 'skipped' : 'created'}`);

async function readPages(path: string): Promise<OcrPage[]> {
  const data = JSON.parse(await readFile(path, 'utf8')) as { pages: OcrPage[] };
  if (data.pages.some((page) => !page.text.trim())) throw new Error(`${path} 存在空白 OCR 页面，需重新识别`);
  return data.pages;
}

async function upsertSource(source: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from('sources').upsert(source);
  if (error) throw error;
}

async function createEmbeddings(values: string[]): Promise<number[][]> {
  const result: number[][] = [];
  for (let index = 0; index < values.length; index += 20) {
    const { embeddings: batch } = await embedMany({
      model: getEmbeddingModel(),
      values: values.slice(index, index + 20),
      dimensions: getEmbeddingDimensions(),
    });
    result.push(...batch);
    console.log(`Embedded ${Math.min(index + 20, values.length)}/${values.length}`);
  }
  return result;
}
