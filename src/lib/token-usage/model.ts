import 'server-only';
import { wrapLanguageModel } from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { currentTokenUsageAccountId } from './context';
import type { TokenUsageFeature } from './features';
import { recordTokenUsage } from './record';
import { normalizeTokenUsage } from './usage';

const deepseek = createDeepSeek();

/**
 * 所有析文 DeepSeek 调用的统一入口：在 provider 返回后、结构化输出校验之前读取真实 usage 并入账。
 * 没有账号上下文（离线脚本/测试）或没有返回 usage 的失败调用不写记录。
 */
export function deepseekModelForUsage(modelId: string, feature: TokenUsageFeature) {
  return wrapLanguageModel({
    model: deepseek(modelId),
    middleware: {
      wrapGenerate: async ({ doGenerate, model }) => {
        const result = await doGenerate();
        const usage = normalizeTokenUsage(result.usage);
        const accountId = currentTokenUsageAccountId();
        if (usage && accountId) {
          await recordTokenUsage({
            accountId,
            providerCallId: crypto.randomUUID(),
            modelId: model.modelId || modelId,
            feature,
            ...usage,
          });
        }
        return result;
      },
    },
  });
}
