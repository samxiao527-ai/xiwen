import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { TokenUsageFeature } from './features';
import type { NormalizedTokenUsage } from './usage';

export interface TokenUsageRecordInput extends NormalizedTokenUsage {
  accountId: string;
  providerCallId: string;
  modelId: string;
  feature: TokenUsageFeature;
}

/**
 * 写入一条按账号归属的 Token 用量。记账失败不得影响已经成功的模型调用或用户请求；
 * 失败的记录只记服务端告警，不补估算数据。
 */
export async function recordTokenUsage(input: TokenUsageRecordInput): Promise<boolean> {
  try {
    const { error } = await createSupabaseAdminClient()
      .from('llm_token_usage_events')
      .upsert({
        user_id: input.accountId,
        provider_call_id: input.providerCallId,
        provider: 'deepseek',
        model_id: input.modelId,
        feature: input.feature,
        input_tokens: input.inputTokens,
        cache_hit_tokens: input.cacheHitTokens,
        cache_miss_tokens: input.cacheMissTokens,
        output_tokens: input.outputTokens,
        reasoning_tokens: input.reasoningTokens,
        total_tokens: input.totalTokens,
      }, { onConflict: 'provider_call_id', ignoreDuplicates: true });
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn('[token-usage] 写入 Token 用量失败，不影响本次模型调用:', error instanceof Error ? error.message : 'unknown');
    return false;
  }
}
