export type ApiRateCategory = 'auth' | 'upload' | 'qa' | 'report' | 'general';

export interface RateLimitRpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export class RateLimitUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('共享限流服务不可用', { cause });
    this.name = 'RateLimitUnavailableError';
  }
}

const DEFAULT_LIMITS: Record<ApiRateCategory, number> = { auth: 10, upload: 20, qa: 30, report: 30, general: 60 };

export async function checkApiRateLimit(client: RateLimitRpcClient, input: {
  userId?: string;
  ip?: string;
  route: string;
  category: ApiRateCategory;
  limit?: number;
  windowSeconds?: number;
}): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  let result: { data: unknown; error: { message?: string } | null };
  try {
    result = await client.rpc('check_api_rate_limit', {
      p_user_id: input.userId ?? null,
      p_ip: input.ip ?? null,
      p_route: input.route,
      p_category: input.category,
      p_limit: input.limit ?? DEFAULT_LIMITS[input.category],
      p_window_seconds: input.windowSeconds ?? 60,
    });
  } catch (error) {
    throw new RateLimitUnavailableError(error);
  }
  if (result.error) throw new RateLimitUnavailableError(result.error);
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as {
    allowed?: boolean;
    retry_after_seconds?: number;
  } | null | undefined;
  if (!row || typeof row.allowed !== 'boolean' || typeof row.retry_after_seconds !== 'number') {
    throw new RateLimitUnavailableError(new Error('限流 RPC 返回无效结果'));
  }
  return { allowed: row.allowed, retryAfterSeconds: row.retry_after_seconds };
}
