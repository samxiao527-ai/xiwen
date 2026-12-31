import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

interface TokenUsageContext {
  accountId: string;
}

const storage = new AsyncLocalStorage<TokenUsageContext>();

/** 在一次已登录请求或后台任务执行期间，把 DeepSeek 调用归属到对应账号。 */
export function withTokenUsageAccount<T>(accountId: string, run: () => T): T {
  return storage.run({ accountId }, run);
}

export function currentTokenUsageAccountId(): string | null {
  return storage.getStore()?.accountId ?? null;
}
