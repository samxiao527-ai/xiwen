import 'server-only';
import { generateText, Output, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { generateWithFallback, getQaModelId } from '@/lib/ai';
import type { KnowledgeChunk } from '@/lib/knowledge/types';
import { qaCandidateSchema, type QaKnowledgeSearch, type QaModelGeneration } from './schema';
import { QA_SYSTEM_PROMPT } from './prompt';

const deepseek = createDeepSeek();

export interface QaProviderUsage {
  providerCallId: string;
  kind: 'model' | 'retrieval' | 'retry';
  inputTokens: number | null;
  outputTokens: number | null;
  reason?: string;
}

export interface QaGenerationContext {
  onProviderCallStart?: (call: Pick<QaProviderUsage, 'providerCallId' | 'kind'>) => Promise<void>;
  onProviderUsage?: (usage: QaProviderUsage) => Promise<void>;
  onStage?: (stage: 'retrieving' | 'generating', state: 'started' | 'completed') => void | Promise<void>;
}

function presentChunks(chunks: KnowledgeChunk[]) {
  return chunks.map((chunk) => ({
    id: chunk.id,
    kind: chunk.kind,
    chapter: chunk.chapter,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    text: chunk.text,
  }));
}

export async function generateQaCandidate(
  prompt: string,
  search: QaKnowledgeSearch,
  context: QaGenerationContext = {},
): Promise<QaModelGeneration> {
  const generate = async (model: ReturnType<typeof deepseek>, fallback: boolean, remainingMs: number): Promise<QaModelGeneration> => {
    const providerCallId = crypto.randomUUID();
    await context.onProviderCallStart?.({ providerCallId, kind: fallback ? 'retry' : 'model' });
    await context.onStage?.('generating', 'started');
    const callProvider = async () => {
      try {
        return await generateText({
        model,
        output: Output.object({ schema: qaCandidateSchema }),
        system: QA_SYSTEM_PROMPT,
        prompt,
        tools: {
          searchKnowledge: tool({
            description: '按需检索 IB 中文 A 官方资料、教材和范文。只返回与查询相关的内容；默认不检索范文。',
            inputSchema: z.object({
              query: z.string().trim().min(1).max(500).describe('围绕当前问题提炼的检索词'),
              includeSamples: z.boolean().default(false).describe('仅在学生明确需要参考或比较范文时设为 true'),
            }),
            execute: async ({ query, includeSamples }) => {
              const result = await search({ query, includeSamples });
              return {
                knowledge: presentChunks(result.knowledge),
                samples: presentChunks(result.samples),
              };
            },
          }),
        },
        stopWhen: stepCountIs(4),
        temperature: 0,
        ...(fallback ? {} : { providerOptions: { deepseek: { thinking: { type: 'disabled' as const } } } }),
          abortSignal: AbortSignal.timeout(remainingMs),
        });
      } catch (error) {
        await context.onProviderUsage?.({
          providerCallId,
          kind: fallback ? 'retry' : 'model',
          inputTokens: null,
          outputTokens: null,
          reason: error instanceof Error ? error.message : 'provider_call_failed',
        });
        throw error;
      }
    };
    const generated = await callProvider();
    await context.onStage?.('generating', 'completed');
    const inputTokens = generated.usage.inputTokens ?? null;
    const outputTokens = generated.usage.outputTokens ?? null;
    await context.onProviderUsage?.({ providerCallId, kind: fallback ? 'retry' : 'model', inputTokens, outputTokens });
    return {
      candidate: generated.output,
      usage: { inputTokens, outputTokens },
    };
  };
  return generateWithFallback({
    primary: (remainingMs) => generate(deepseek(getQaModelId()), false, remainingMs),
    timeoutMs: 35_000,
  });
}
