// 统一的 embedding 模型入口：固定走硅基流动（SiliconFlow）BAAI/bge-m3（1024 维，国内直连）。
// 如需调整维度，须同步修改数据库向量维度（见 supabase/migrations/0002）。
import type { EmbeddingModelV4 } from '@ai-sdk/provider';

interface SiliconFlowEmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
  usage?: { prompt_tokens: number; total_tokens: number };
}

export function getEmbeddingModel(): EmbeddingModelV4 {
  const apiKey = process.env.EMBEDDING_API_KEY ?? process.env.SILICONFLOW_API_KEY;
  if (!apiKey) {
    throw new Error('缺少 embedding API key：请配置 SILICONFLOW_API_KEY（或 EMBEDDING_API_KEY）');
  }
  const modelId = process.env.EMBEDDING_MODEL ?? 'BAAI/bge-m3';
  const baseURL = process.env.EMBEDDING_BASE_URL ?? 'https://api.siliconflow.cn/v1';

  return {
    specificationVersion: 'v4',
    provider: 'siliconflow',
    modelId,
    maxEmbeddingsPerCall: 32,
    supportsParallelCalls: true,
    async doEmbed({ values, abortSignal }) {
      const response = await fetch(`${baseURL}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelId,
          input: values,
          encoding_format: 'float',
        }),
        signal: abortSignal,
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`embedding 请求失败: ${response.status} ${text}`);
      }
      const data = await response.json() as SiliconFlowEmbeddingResponse;
      const embeddings = data.data
        .slice()
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
      return { embeddings, warnings: [] };
    },
  };
}

// bge-m3 输出固定 1024 维，不接受 dimensions 参数（传了会 400）。
export function getEmbeddingDimensions(): number | undefined {
  return process.env.EMBEDDING_DIMENSIONS ? Number(process.env.EMBEDDING_DIMENSIONS) : undefined;
}
