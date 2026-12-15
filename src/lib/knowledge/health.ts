export interface KnowledgeSourceHealthInput {
  sourceId: string;
  title: string;
  chunks: number;
  withEmbeddings: number;
  kinds: Record<string, number>;
}

export function developmentKnowledgeNotice(chunkCount: number): string | null {
  return chunkCount === 0
    ? '开发环境知识库为空：请先运行 npm run knowledge:import，再用 npm run knowledge:health 检查导入与 embedding 覆盖率。'
    : null;
}

export function summarizeKnowledgeHealth(sources: KnowledgeSourceHealthInput[]) {
  const totalChunks = sources.reduce((sum, source) => sum + source.chunks, 0);
  const totalEmbedded = sources.reduce((sum, source) => sum + source.withEmbeddings, 0);
  const status = totalChunks === 0
    ? 'empty'
    : totalEmbedded < totalChunks || sources.some((source) => source.chunks === 0)
      ? 'degraded'
      : 'healthy';
  return {
    status: status as 'empty' | 'degraded' | 'healthy',
    totalChunks,
    totalEmbedded,
    embeddingCoverage: totalChunks === 0 ? 0 : totalEmbedded / totalChunks,
    sources: sources.map((source) => ({
      ...source,
      embeddingCoverage: source.chunks === 0 ? 0 : source.withEmbeddings / source.chunks,
    })),
  };
}
