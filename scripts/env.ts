import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** 支持 --env <name> / ENV_FILE 显式选择环境文件（如 test → .env.test）。 */
export function resolveEnvFile(defaultName = '.env.local'): string {
  const flagIndex = process.argv.indexOf('--env');
  const raw = (flagIndex !== -1 ? process.argv[flagIndex + 1] : undefined) ?? process.env.ENV_FILE;
  if (!raw) return defaultName;
  const name = raw.startsWith('.env') ? raw : `.env.${raw}`;
  if (!existsSync(resolve(process.cwd(), name))) {
    throw new Error(`指定环境文件不存在：${name}（--env <name> 或 ENV_FILE 对应 .env.<name>）`);
  }
  return name;
}

/** 测试模型覆盖键：TEST_<KEY> 存在且非空时优先于 <KEY>，供测试/验收使用。 */
export const TEST_MODEL_OVERRIDE_KEYS = [
  'GRADING_MODEL', 'ANALYSIS_MODEL', 'QA_MODEL', 'QUICK_REVIEW_MODEL',
  'INTENT_MODEL', 'VISION_MODEL', 'EMBEDDING_MODEL',
] as const;

export function applyTestModelOverrides(keys: readonly string[] = TEST_MODEL_OVERRIDE_KEYS): void {
  for (const key of keys) {
    const testValue = process.env[`TEST_${key}`];
    if (testValue !== undefined && testValue !== '') process.env[key] = testValue;
  }
}

export function loadProjectEnv(filename = '.env.local', options: { overwrite?: boolean } = {}): void {
  const path = resolve(process.cwd(), filename);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    if (!options.overwrite && process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  applyTestModelOverrides();
}

/** 数据安全红线：只允许写本地 Supabase（127.0.0.1 / localhost / ::1），绝不写生产库。 */
export function assertLocalSupabase(url: string | undefined): void {
  if (!url) throw new Error('缺少 NEXT_PUBLIC_SUPABASE_URL，无法确认导入目标数据库');
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    throw new Error(`Supabase URL 无效：${url}`);
  }
  const isLocal = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
  if (!isLocal) {
    throw new Error(
      `安全红线：导入脚本只允许写本地 Supabase（127.0.0.1:54321），` +
      `当前 NEXT_PUBLIC_SUPABASE_URL=${url}。请用 --env test（或 ENV_FILE）指定本地环境文件，绝不写生产库。`,
    );
  }
}
