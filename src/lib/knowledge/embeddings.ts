// 统一的 embedding 模型入口：固定走硅基流动（SiliconFlow）BAAI/bge-m3（1024 维，国内直连）。
// 如需调整维度，须同步修改数据库向量维度（见 supabase/migrations/0002）。
import type { EmbeddingModelV4 } from '@ai-sdk/provider';

interface SiliconFlowEmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
  usage?: { prompt_tokens: number; total_tokens: number };
}

export interface EmbeddingBalanceCheck {
  status: 'ok' | 'low' | 'insufficient' | 'unavailable' | 'skipped';
  /** 可读余额（元）；余额接口不可用（如 SiliconFlow 已下线 /user/info）时为 null */
  balance?: number | null;
  threshold?: number;
  reason?: string;
}

const DEFAULT_BALANCE_WARN_CNY = 1;
const DEFAULT_BALANCE_BLOCK_CNY = 0;

function getEmbeddingEndpoint(): { apiKey: string; baseURL: string } {
  const apiKey = process.env.EMBEDDING_API_KEY ?? process.env.SILICONFLOW_API_KEY;
  if (!apiKey) {
    throw new Error('缺少 embedding API key：请配置 SILICONFLOW_API_KEY（或 EMBEDDING_API_KEY）');
  }
  const baseURL = process.env.EMBEDDING_BASE_URL ?? 'https://api.siliconflow.cn/v1';
  return { apiKey, baseURL };
}

export function getEmbeddingModel(): EmbeddingModelV4 {
  const { apiKey, baseURL } = getEmbeddingEndpoint();
  const modelId = process.env.EMBEDDING_MODEL ?? 'BAAI/bge-m3';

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

// ---------------------------------------------------------------------------
// embedding 余额/配额预检（导入路径在 import-knowledge.ts 中集成）
// 背景：SiliconFlow 已于 2026-08-14 下线 /user/info 余额接口（返回 20092），
// 官方至今未提供替代 API。因此：先尝试 /user/info（其他 OpenAI 兼容提供商可用），
// 读不到余额时改用最小 embedding 请求探针（402/code 30001 = 余额不足）。
// 阈值：EMBEDDING_BALANCE_WARN_CNY（默认 1，低于则告警）、
//       EMBEDDING_BALANCE_BLOCK_CNY（默认 0，低于则导入路径报错退出）。
// 跳过：SKIP_BALANCE_CHECK 非空即跳过；显式设置 EMBEDDING_BASE_URL（非默认提供商）也跳过。
// ---------------------------------------------------------------------------

export async function checkEmbeddingBalance(options: {
  warnThreshold?: number;
  blockThreshold?: number;
} = {}): Promise<EmbeddingBalanceCheck> {
  if (process.env.SKIP_BALANCE_CHECK) {
    console.warn('[embedding] SKIP_BALANCE_CHECK 已设置，跳过余额/配额预检');
    return { status: 'skipped' };
  }
  const warnThreshold = options.warnThreshold ?? Number(
    process.env.EMBEDDING_BALANCE_WARN_CNY ?? DEFAULT_BALANCE_WARN_CNY,
  );
  const blockThreshold = options.blockThreshold ?? Number(
    process.env.EMBEDDING_BALANCE_BLOCK_CNY ?? DEFAULT_BALANCE_BLOCK_CNY,
  );
  if (!Number.isFinite(warnThreshold) || !Number.isFinite(blockThreshold)) {
    throw new Error('EMBEDDING_BALANCE_WARN_CNY / EMBEDDING_BALANCE_BLOCK_CNY 必须是数字（单位：元）');
  }
  const { apiKey, baseURL } = getEmbeddingEndpoint();
  // 自定义 EMBEDDING_BASE_URL 时无法假定 user/info 语义，不做余额预检。
  if (process.env.EMBEDDING_BASE_URL) {
    console.warn(`[embedding] 检测到自定义 EMBEDDING_BASE_URL（${baseURL}），跳过余额预检`);
    return { status: 'skipped' };
  }

  const balance = await tryReadBalance(apiKey, baseURL);
  if (balance !== null) {
    if (balance < blockThreshold) {
      const reason = `embedding 账户余额 ${balance} 元，低于阻断阈值 ${blockThreshold} 元`;
      console.error(`[embedding] 缺额阻断：${reason}`);
      return { status: 'insufficient', balance, threshold: blockThreshold, reason };
    }
    if (balance < warnThreshold) {
      console.warn(`[embedding] 余额告警：账户余额 ${balance} 元，低于告警阈值 ${warnThreshold} 元；如依赖免费额度可忽略`);
      return { status: 'low', balance, threshold: warnThreshold, reason: `余额 ${balance} 元 < 告警阈值 ${warnThreshold} 元` };
    }
    return { status: 'ok', balance };
  }
  return probeEmbeddingQuota(apiKey, baseURL);
}

async function tryReadBalance(apiKey: string, baseURL: string): Promise<number | null> {
  try {
    const response = await fetch(`${baseURL}/user/info`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null; // 404 / 410 / 20092（SiliconFlow 已下线）→ 改用探针
    const payload = await response.json() as { data?: { balance?: string | number } | null };
    const raw = payload?.data?.balance;
    if (raw === undefined || raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

async function probeEmbeddingQuota(apiKey: string, baseURL: string): Promise<EmbeddingBalanceCheck> {
  console.warn('[embedding] 余额接口不可用（SiliconFlow 已于 2026-08-14 下线 /user/info），改用最小请求探针确认配额');
  try {
    const response = await fetch(`${baseURL}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.EMBEDDING_MODEL ?? 'BAAI/bge-m3',
        input: ['embedding 余额预检'],
        encoding_format: 'float',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      console.warn('[embedding] 配额探针通过（无法读取精确余额，请在 cloud.siliconflow.cn 控制台查看）');
      return { status: 'ok', balance: null };
    }
    const text = await response.text();
    const reason = `embedding 最小请求探针失败：HTTP ${response.status} ${text.slice(0, 300)}`;
    if (response.status === 402 || text.includes('30001') || /balance/i.test(text)) {
      console.error(`[embedding] 缺额阻断：${reason}`);
      return { status: 'insufficient', balance: null, reason };
    }
    if (response.status === 401 || response.status === 403) {
      console.error(`[embedding] API key 可能无效：${reason}`);
      return { status: 'unavailable', reason };
    }
    console.error(`[embedding] ${reason}`);
    return { status: 'unavailable', reason };
  } catch (error) {
    const reason = `余额预检网络请求失败：${error instanceof Error ? error.message : String(error)}`;
    console.error(`[embedding] ${reason}`);
    return { status: 'unavailable', reason };
  }
}
