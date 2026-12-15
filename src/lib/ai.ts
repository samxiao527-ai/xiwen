import 'server-only';
import { generateText, Output } from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { aiGradingSchema } from '@/lib/grading/schema';
import { GRADING_SYSTEM_PROMPT } from '@/lib/grading/prompt';
import { aiEssayObservationSchema } from '@/lib/analysis/schema';
import { ANALYSIS_SYSTEM_PROMPT } from '@/lib/analysis/prompt';
import { chatIntentCandidateSchema } from '@/lib/chat/schema';
import { CHAT_INTENT_SYSTEM_PROMPT } from '@/lib/chat/prompt';
import { serverErrorMetadata } from '@/lib/ui-errors';

// 所有生成模型统一走 DeepSeek；embedding 由 knowledge/embeddings.ts 独立配置。
const deepseek = createDeepSeek();
const MAX_MODEL_ATTEMPTS = 3;

export class ModelGenerationError extends Error {
  readonly attemptsUsed: number;
  readonly retryable: boolean;

  constructor(cause: unknown, attemptsUsed: number) {
    super(cause instanceof Error ? cause.message : '模型调用失败', { cause });
    this.name = 'ModelGenerationError';
    this.attemptsUsed = attemptsUsed;
    this.retryable = isRetryableProviderError(cause);
  }
}

function providerStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const value = (error as { status?: unknown; statusCode?: unknown }).status
    ?? (error as { statusCode?: unknown }).statusCode;
  return typeof value === 'number' ? value : null;
}

export function isTimeoutError(error: unknown): boolean {
  if (error instanceof ModelGenerationError) return isTimeoutError(error.cause);
  if (typeof error !== 'object' || error === null) return false;
  const name = String((error as { name?: unknown }).name ?? '');
  const message = error instanceof Error ? error.message : String(error);
  return name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|timeout|deadline exceeded/i.test(message);
}

function isRetryableProviderError(error: unknown): boolean {
  const status = providerStatus(error);
  return isTimeoutError(error) || (status !== null && status >= 500);
}

async function loggedModelCall<T>(modelId: string, call: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await call();
    console.log(`[model] ${modelId} 成功，耗时 ${Date.now() - started}ms`);
    return result;
  } catch (error) {
    console.warn(`[model] ${modelId} 失败，耗时 ${Date.now() - started}ms`, serverErrorMetadata(error));
    throw error;
  }
}

export async function generateWithFallback<T>(input: {
  primary: (remainingMs: number) => Promise<T>;
  fallback?: (remainingMs: number) => Promise<T>;
  previousAttempts?: number;
  timeoutMs?: number;
}): Promise<T> {
  const previousAttempts = input.previousAttempts ?? 0;
  const calls = [input.primary, input.fallback]
    .filter((call): call is (remainingMs: number) => Promise<T> => Boolean(call))
    .slice(0, Math.max(0, MAX_MODEL_ATTEMPTS - previousAttempts));
  const deadline = input.timeoutMs === undefined ? null : Date.now() + input.timeoutMs;
  let lastError: unknown = new Error('模型调用预算已耗尽');
  for (let index = 0; index < calls.length; index += 1) {
    try {
      const remainingMs = deadline === null ? 0 : Math.max(0, deadline - Date.now());
      if (deadline !== null && remainingMs === 0) {
        throw new DOMException('模型调用总时限已耗尽', 'TimeoutError');
      }
      return await calls[index](remainingMs);
    } catch (error) {
      lastError = error;
      if (!isRetryableProviderError(error) || index === calls.length - 1) {
        throw new ModelGenerationError(error, index + 1);
      }
    }
  }
  throw new ModelGenerationError(lastError, 0);
}

export function getGradingTimeoutMs(): number {
  const configured = Number(process.env.GRADING_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? Math.min(configured, 240_000) : 100_000;
}

export function getGradingModelId(): string {
  return process.env.GRADING_MODEL ?? 'deepseek-v4-pro';
}

export function getAnalysisModelId(): string {
  return process.env.ANALYSIS_MODEL ?? getGradingModelId();
}

export function getQaModelId(): string {
  return process.env.QA_MODEL ?? 'deepseek-flash';
}

// 意图识别频率远高于批改，使用最便宜的小模型（deepseek-flash，可用 INTENT_MODEL 覆盖）。
export function getChatIntentModelId(): string {
  return process.env.INTENT_MODEL ?? 'deepseek-flash';
}

// 图片 OCR 使用 DeepSeek 视觉模型；可透过 VISION_MODEL 覆盖。
export function getVisionModelId(): string {
  return process.env.VISION_MODEL ?? 'deepseek-v4-flash-vision-exp';
}

const OCR_SYSTEM_PROMPT = `你是一部高精度的 OCR 引擎。请仔细识别图片中的全部文字，按原样输出，不要翻译、不要改写、不要添加解释。保留段落与换行。如果图片中没有可识别的文字，只回复空字符串。`;

async function extractTextWithDeepSeek(imageBytes: Uint8Array, mediaType: string): Promise<string> {
  console.log('[ocr] 使用 DeepSeek 视觉模型:', getVisionModelId());
  const { text } = await generateText({
    model: deepseek(getVisionModelId()),
    system: OCR_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: '请提取这张图片里的全部文字。' },
          { type: 'file', mediaType, data: { type: 'data', data: imageBytes }, filename: 'upload' },
        ],
      },
    ],
    temperature: 0,
    abortSignal: AbortSignal.timeout(45_000),
  });
  return text.trim();
}

export async function extractTextFromImage(imageBytes: Uint8Array, mediaType: string): Promise<string> {
  return extractTextWithDeepSeek(imageBytes, mediaType);
}

export async function generateGradingCandidate(
  prompt: string,
  options: { previousAttempts?: number } = {},
): Promise<unknown> {
  const generate = async (model: ReturnType<typeof deepseek>, modelId: string, remainingMs: number) => {
    const { output } = await loggedModelCall(modelId, () => generateText({
      model,
      output: Output.object({ schema: aiGradingSchema }),
      system: GRADING_SYSTEM_PROMPT,
      prompt,
      temperature: 0,
      abortSignal: AbortSignal.timeout(remainingMs),
    }));
    return output;
  };
  return generateWithFallback({
    primary: (remainingMs) => generate(deepseek(getGradingModelId()), getGradingModelId(), remainingMs),
    previousAttempts: options.previousAttempts,
    timeoutMs: getGradingTimeoutMs(),
  });
}

export async function generateAnalysisObservation(prompt: string): Promise<unknown> {
  return generateWithFallback({
    primary: async (remainingMs) => {
      const modelId = getAnalysisModelId();
      const { output } = await loggedModelCall(modelId, () => generateText({
        model: deepseek(modelId),
        output: Output.object({ schema: aiEssayObservationSchema }),
        system: ANALYSIS_SYSTEM_PROMPT,
        prompt,
        temperature: 0,
        abortSignal: AbortSignal.timeout(remainingMs),
      }));
      return output;
    },
    timeoutMs: getGradingTimeoutMs(),
  });
}

// 聊天协调：模型只产出意图/槽位候选，权限、追问、确认与分派由 coordinator 确定性完成。
// DeepSeek 思考模式默认开启会忽略 temperature 并消耗推理 token；意图识别是简单槽位提取，关闭思考模式省钱省延迟。
export async function generateChatIntent(prompt: string): Promise<unknown> {
  const { output } = await generateText({
    model: deepseek(getChatIntentModelId()),
    output: Output.object({ schema: chatIntentCandidateSchema }),
    system: CHAT_INTENT_SYSTEM_PROMPT,
    prompt,
    temperature: 0,
    providerOptions: { deepseek: { thinking: { type: 'disabled' } } },
    abortSignal: AbortSignal.timeout(35_000),
  });
  return output;
}
