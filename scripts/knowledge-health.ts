import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { retrieveKnowledge } from '../src/lib/knowledge/retrieval';
import { summarizeKnowledgeHealth, type KnowledgeSourceHealthInput } from '../src/lib/knowledge/health';
import { loadProjectEnv, resolveEnvFile } from './env';

const KINDS = ['official_rubric', 'official_guide', 'textbook', 'sample'] as const;
const HEALTH_QUERY = 'Paper 2 Criterion C 满分与评分要求';

async function countChunks(
  admin: SupabaseClient,
  sourceId: string,
  options: { kind?: string; embedded?: boolean } = {},
): Promise<number> {
  let query = admin.from('knowledge_chunks')
    .select('id', { count: 'exact', head: true })
    .eq('source_id', sourceId);
  if (options.kind) query = query.eq('kind', options.kind);
  if (options.embedded) query = query.not('embedding', 'is', null);
  const { count, error } = await query;
  if (error) throw new Error(`统计知识块失败：${error.message}`);
  return count ?? 0;
}

async function inspectSources(admin: SupabaseClient): Promise<KnowledgeSourceHealthInput[]> {
  const { data, error } = await admin.from('sources').select('id,title').eq('status', 'active').order('id');
  if (error) throw new Error(`读取资料来源失败：${error.message}`);
  const sources = (data ?? []) as Array<{ id: string; title: string }>;
  return Promise.all(sources.map(async (source) => {
    const [chunks, withEmbeddings, ...kindCounts] = await Promise.all([
      countChunks(admin, source.id),
      countChunks(admin, source.id, { embedded: true }),
      ...KINDS.map((kind) => countChunks(admin, source.id, { kind })),
    ]);
    return {
      sourceId: source.id,
      title: source.title,
      chunks,
      withEmbeddings,
      kinds: Object.fromEntries(KINDS.map((kind, index) => [kind, kindCounts[index]])),
    };
  }));
}

async function main() {
  // 数据安全：先读 .env.local 取 API key，再用所选环境文件覆写 Supabase 连接值。
  // 默认 .env.test（本地 Supabase 127.0.0.1:54321）；可用 --env <name> 或 ENV_FILE 显式选择（只读，不限制远程）。
  loadProjectEnv();
  const envFile = resolveEnvFile('.env.test');
  loadProjectEnv(envFile, { overwrite: true });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY，请先完成 Supabase 配置');
  }
  console.error(`[knowledge-health] env=${envFile} target=${url}`);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const summary = summarizeKnowledgeHealth(await inspectSources(admin));
  const retrieval = await retrieveKnowledge({
    query: HEALTH_QUERY,
    assessmentType: 'paper2',
    limit: 6,
    sampleLimit: 0,
    threshold: 0.32,
    logQuery: HEALTH_QUERY,
  });
  const top6 = retrieval.knowledge.map((chunk) => ({
    id: chunk.id,
    kind: chunk.kind,
    similarity: chunk.similarity ?? null,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
  }));
  console.log(JSON.stringify({ ...summary, fixedQuery: HEALTH_QUERY, top6 }, null, 2));
  if (summary.status !== 'healthy' || top6.length === 0) {
    console.error('知识库未就绪：请检查知识导入、embedding 覆盖率和检索阈值。');
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`知识库健康检查失败：${error instanceof Error ? error.message : '未知错误'}`);
  console.error('请检查 Supabase 与 embedding 配置；半导入可使用 npm run knowledge:import 补齐。');
  process.exitCode = 1;
});
