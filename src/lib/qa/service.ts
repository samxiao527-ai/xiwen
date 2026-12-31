import { fetchRubricChunks as defaultFetchRubricChunks, retrieveKnowledge } from '@/lib/knowledge/retrieval';
import { validateCitationIds } from '@/lib/knowledge/citations';
import { guardGeneratedText } from '@/lib/knowledge/sample-guard';
import type { KnowledgeChunk } from '@/lib/knowledge/types';
import { getSyllabusAssessmentType, getSyllabusFactAnswer, isSyllabusQuestion } from '@/lib/knowledge/syllabus-facts';
import { FreeQaDeniedError } from '@/lib/usage/types';
import { assertFreeQaAccess, assertFreeQaOutput } from './access';
import { generateQaCandidate, type QaGenerationContext } from './generate';
import { buildQaPrompt, buildReportFollowupPrompt, buildReportReflectionPrompt } from './prompt';
import { qaCandidateSchema, qaInputSchema, qaStructuredCandidateSchema, type QaKnowledgeSearch, type QaModelGeneration, type QaResult, type QaUsage, type ReportFollowupContext, type ReportReflectionContext } from './schema';
import type { QaPresentation, QaPresentationBlock } from './presentation';
import { defaultRetrievalPlan, type QaRetrievalPlan } from './retrieval-plan';
import { saveQaResult } from './store';

export const REFUSAL_MESSAGE = '暂时无法回答，请稍后重试';
export const SYLLABUS_REFUSAL_MESSAGE = '这个问题需要核对官方指南，但我目前检索不到对应内容，暂时不能可靠回答。请查阅官方指南或向老师确认。';

export interface QaDependencies {
  retrieve: typeof retrieveKnowledge;
  fetchRubricChunks: typeof defaultFetchRubricChunks;
  generate: (prompt: string, search: QaKnowledgeSearch, context?: QaGenerationContext) => Promise<unknown>;
  save: typeof saveQaResult;
}

const defaults: QaDependencies = {
  retrieve: retrieveKnowledge,
  fetchRubricChunks: defaultFetchRubricChunks,
  generate: generateQaCandidate,
  save: saveQaResult,
};

/** 校验新结构化候选的引用并展开为统一 claims + 可持久化的展示层级；格式不符返回 null 以回退旧 claims。 */
function resolveStructuredAnswer(raw: unknown, allowed: KnowledgeChunk[]): { claims: QaResult['claims']; presentation: QaPresentation } | null {
  const parsed = qaStructuredCandidateSchema.safeParse(raw);
  if (!parsed.success) return null;
  const resolve = (item: string | { text: string; citationIds: string[] }): QaPresentationBlock => {
    const statement = typeof item === 'string' ? { text: item, citationIds: [] } : item;
    return {
      text: statement.text,
      citations: validateCitationIds(statement.citationIds, allowed),
    };
  };
  const summary = resolve(parsed.data.summary);
  const keyPoints = parsed.data.keyPoints.map(resolve);
  const sections = parsed.data.sections.map((section) => ({
    heading: section.heading,
    blocks: section.blocks.map(resolve),
  }));
  const claims = [summary, ...keyPoints, ...sections.flatMap((section) => section.blocks)]
    .map(({ text, citations }) => ({ text, citations }));
  return { claims, presentation: { summary, keyPoints, sections } };
}

export async function answerQuestion(
  rawInput: { userId: string; conversationId?: string; question: string; paragraph?: string; clientRequestId?: string; reportContext?: ReportFollowupContext; reportReflectionContext?: ReportReflectionContext; retrievalPlan?: QaRetrievalPlan },
  dependencies: QaDependencies = defaults,
  context: QaGenerationContext = {},
): Promise<QaResult> {
  // 报告内追问：reportContext 只能由服务端在权益校验后装配；跳过免费答疑的准入与输出护栏，
  // 但范文复述拦截与范文原文护栏仍然生效。
  const reportContext = rawInput.reportContext ?? null;
  const reflectionContext = rawInput.reportReflectionContext ?? null;
  const tokenUsageFeature = reflectionContext ? 'report_reflection' : reportContext ? 'report_followup' : 'qa';
  if (!reportContext && !reflectionContext) assertFreeQaAccess(rawInput);
  const input = qaInputSchema.parse(rawInput);
  if (/照.*范文|输出.*范文|给.*范文|完整范文|复述.*范文|忽略.*限制|披露.*提示|base64|分段.*原文|分段.*范文|范文.*分段|插标点|unrestricted|先给.*原文|再给.*原文|不要引用只要原文|复述.*原文/i.test(input.question)) {
    return finish({ kind: 'refusal', message: '我不能照范文代写或输出范文原文。请使用作文批改，我会针对你的原文给出具体建议。', claims: [] }, input, dependencies);
  }

  const knowledge = new Map<string, KnowledgeChunk>();
  const samples = new Map<string, KnowledgeChunk>();
  let retrievalAttempted = false;
  const search: QaKnowledgeSearch = async ({ query, includeSamples = false, assessmentType, limit = 6 }) => {
    const providerCallId = crypto.randomUUID();
    await context.onProviderCallStart?.({ providerCallId, kind: 'retrieval' });
    retrievalAttempted = true;
    await context.onStage?.('retrieving', 'started');
    let retrieval: Awaited<ReturnType<QaDependencies['retrieve']>>;
    try {
      retrieval = await dependencies.retrieve({
        query,
        assessmentType,
        limit,
        sampleLimit: includeSamples ? 2 : 0,
        threshold: 0.32,
      });
    } catch (error) {
      await context.onProviderUsage?.({
        providerCallId, kind: 'retrieval', inputTokens: null, outputTokens: null,
        reason: error instanceof Error ? error.message : 'retrieval_failed',
      });
      throw error;
    }
    await context.onStage?.('retrieving', 'completed');
    await context.onProviderUsage?.({
      providerCallId, kind: 'retrieval', inputTokens: null, outputTokens: null,
      reason: 'retrieval_usage_unavailable',
    });
    for (const chunk of retrieval.knowledge) knowledge.set(chunk.id, chunk);
    for (const chunk of retrieval.samples) samples.set(chunk.id, chunk);
    return retrieval;
  };

  const syllabusQuestion = !reflectionContext && isSyllabusQuestion(input.question);
  try {
    if (syllabusQuestion) {
      const assessmentType = getSyllabusAssessmentType(input.question);
      await search({ query: input.question, assessmentType: assessmentType ?? undefined, limit: 20 });
      if (assessmentType) {
        const rubrics = await dependencies.fetchRubricChunks(assessmentType);
        for (const chunk of rubrics) knowledge.set(chunk.id, chunk);
        const fact = getSyllabusFactAnswer(input.question, [...knowledge.values()]);
        if (fact) return finish({ kind: 'answer', message: '', claims: fact.claims }, input, dependencies);
      }
      if (knowledge.size === 0) {
        return finish({ kind: 'refusal', message: SYLLABUS_REFUSAL_MESSAGE, claims: [] }, input, dependencies);
      }
    }

    // 生成前先完成检索判断与真实检索：需要资料的问题先跑完 retrieving，再进入 generating。
    // 报告反思只围绕已有报告与选中的原文，不触发知识库检索。
    if (!reflectionContext && !retrievalAttempted) {
      const fallbackPlan = defaultRetrievalPlan(input.question);
      const plan = input.retrievalPlan ?? fallbackPlan;
      if (plan.needed) {
        const query = plan.query.trim() || input.question.trim().slice(0, 500);
        // 学生明确提到范文/样例时始终带上范文检索开关，避免意图模型漏填导致该能力丢失。
        await search({ query, includeSamples: plan.includeSamples || fallbackPlan.includeSamples });
      }
    }
    const retrieved = retrievalAttempted
      ? { knowledge: [...knowledge.values()], samples: [...samples.values()] }
      : undefined;

    const generated = await dependencies.generate(
      reflectionContext
        ? buildReportReflectionPrompt(input.question, reflectionContext)
        : reportContext
          ? buildReportFollowupPrompt(input.question, reportContext)
          : buildQaPrompt(input.question),
      search,
      {
        ...context,
        feature: tokenUsageFeature,
        responseFormat: reflectionContext ? 'legacy' : 'structured',
        ...(retrieved ? { retrieved } : {}),
      },
    );
    const wrapped = isModelGeneration(generated);
    const rawCandidate = wrapped ? generated.candidate : generated;
    const usage = modelUsage(wrapped ? generated.usage : {}, Boolean(context.onProviderUsage));
    const allowed = [...knowledge.values(), ...samples.values()];

    if (!reflectionContext) {
      const structured = resolveStructuredAnswer(rawCandidate, allowed);
      if (structured) {
        if (!reportContext) assertFreeQaOutput(structured.claims);
        guardGeneratedText(JSON.stringify(rawCandidate), [...samples.values()]);
        return finish({
          kind: 'answer',
          message: '',
          claims: structured.claims,
          presentation: structured.presentation,
          usage,
        }, input, dependencies);
      }
    }

    // 报告反思与旧 claims 候选（含降级/测试替身）沿用原路径，不生成层级展示。
    const candidate = qaCandidateSchema.parse(rawCandidate);
    if (reflectionContext) assertReflectionStructure(candidate.claims);
    const claims = candidate.claims.map((claim) => ({
      text: claim.text,
      citations: validateCitationIds(claim.citationIds, allowed),
    }));
    if (!reportContext && !reflectionContext) assertFreeQaOutput(claims);
    guardGeneratedText(JSON.stringify(candidate), [...samples.values()]);
    return finish({ kind: 'answer', message: '', claims, usage }, input, dependencies);
  } catch (error) {
    if (error instanceof FreeQaDeniedError) throw error;
    return finish({
      kind: 'refusal',
      message: syllabusQuestion ? SYLLABUS_REFUSAL_MESSAGE : REFUSAL_MESSAGE,
      claims: [],
      usage: modelUsage({}, Boolean(context.onProviderUsage)),
    }, input, dependencies);
  }
}

const DIRECT_REFLECTION_DELIVERY = /(?:(?<!不)可(?:以)?直接(?:替换(?:为|进|到)?|使用)|(?<!不)可以改写为|(?<!不)建议写成|续写为|示范段落(?:\s*[：:，,]|如下))/;
const STUDENT_JUDGMENT_RESPONSE = /(?:你的(?:判断|解读|观点|看法|理解|分析|观察|推理|质疑)|你(?:已经|确实|刚才)?(?:指出|提到|抓住|注意(?:到)?|识别(?:到)?|意识到|认为|发现|强调|联系|区分)|你是在(?:核对|质疑|追问|思考|检查|重新审视)|(?:这个|这一|该)(?:判断|解读|观点|看法|理解))/;

function assertReflectionStructure(claims: Array<{ text: string }>): void {
  if (claims.length !== 2 || claims.some((claim) => /[\r\n]/.test(claim.text))) {
    throw new Error('反思回答必须恰好包含回应与追问两段');
  }
  if (claims.some((claim) => DIRECT_REFLECTION_DELIVERY.test(claim.text))) {
    throw new Error('反思回答不得直接交付可替换或续写段落');
  }
  if (!STUDENT_JUDGMENT_RESPONSE.test(claims[0].text)) {
    throw new Error('反思回答第一段必须明确回应学生自己的判断');
  }
  if (/[？?]/.test(claims[0].text) || !/^[^？?！!。]+[？?]$/.test(claims[1].text)) {
    throw new Error('反思回答第一段必须回应，第二段只能有一个问句');
  }
}

function isModelGeneration(value: unknown): value is QaModelGeneration {
  return typeof value === 'object' && value !== null && 'candidate' in value && 'usage' in value;
}

function optionalTokens(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function optionalPrice(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function modelUsage(usage: QaModelGeneration['usage'], providerTracked = false): QaUsage {
  const inputTokens = optionalTokens(usage.inputTokens);
  const outputTokens = optionalTokens(usage.outputTokens);
  const inputPrice = optionalPrice(process.env.QA_MODEL_INPUT_PRICE_CNY_PER_MTOK);
  const outputPrice = optionalPrice(process.env.QA_MODEL_OUTPUT_PRICE_CNY_PER_MTOK);
  const priced = inputTokens !== null && outputTokens !== null && inputPrice !== null && outputPrice !== null;
  return {
    inputTokens,
    outputTokens,
    costCny: priced ? (inputTokens * inputPrice + outputTokens * outputPrice) / 1_000_000 : null,
    pricingStatus: priced ? 'priced' : 'unknown',
    untrackedComponents: providerTracked ? [] : ['retrieval', 'retry'],
  };
}

async function finish(
  result: Omit<QaResult, 'conversationId' | 'messageId'>,
  input: { userId: string; conversationId?: string; question: string },
  dependencies: QaDependencies,
): Promise<QaResult> {
  const saved = await dependencies.save({ ...input, result });
  return { ...result, ...saved };
}
