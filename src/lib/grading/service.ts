import { reportMaxScore } from '@/lib/domain';
import { retrieveKnowledge } from '@/lib/knowledge/retrieval';
import { getLockedRubric, getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import { validateCitationIds } from '@/lib/knowledge/citations';
import { guardGeneratedText } from '@/lib/knowledge/sample-guard';
import { GUIDE_VERSION } from '@/lib/domain';
import { generateGradingCandidate } from '@/lib/ai';
import { readMaterial } from '@/lib/material-store';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { isImageMaterial, type MaterialRef } from './materials';
import { buildGradingPrompt } from './prompt';
import { verifyEssayEvidence, locateEssayEvidence, type EssayEvidence } from './evidence';
import { sourceFilesOf } from './source-pages';
import {
  parseAiGrading,
  parseGradingInput,
  type GradingImageAttachment,
  type GradingImageRole,
  type GradingInput,
  type GradingReport,
} from './schema';

export interface GradingGenerationOptions {
  previousAttempts?: number;
  images?: GradingImageAttachment[];
}

export type GradingImageLoader = (
  userId: string,
  material: MaterialRef,
) => Promise<{ bytes: Uint8Array; mimeType: string } | null>;

export interface GradingDependencies {
  generate: (prompt: string, options?: GradingGenerationOptions) => Promise<unknown>;
  retrieve: typeof retrieveKnowledge;
  loadImage?: GradingImageLoader;
}

async function loadStoredImage(userId: string, material: MaterialRef): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const stored = await readMaterial(createSupabaseAdminClient(), userId, material.id);
  if (!stored || !stored.mimeType.startsWith('image/')) return null;
  return { bytes: stored.bytes, mimeType: stored.mimeType };
}

const defaultDependencies: GradingDependencies & { loadImage: GradingImageLoader } = {
  generate: generateGradingCandidate,
  retrieve: retrieveKnowledge,
  loadImage: loadStoredImage,
};

/** 只有 Paper 1 的「被分析原文」图片直接交给视觉模型；学生作文必须先 OCR 成文字再批改。 */
export function collectGradingImages(input: GradingInput): Array<{
  role: GradingImageRole;
  responseIndex: number;
  material: MaterialRef;
  sourcePage?: number;
  sourcePageCount?: number;
}> {
  const refs: Array<{
    role: GradingImageRole;
    responseIndex: number;
    material: MaterialRef;
    sourcePage?: number;
    sourcePageCount?: number;
  }> = [];
  if (input.assessmentType !== 'paper1') return refs;
  input.responses.forEach((response, responseIndex) => {
    const sourceFiles = sourceFilesOf(response);
    sourceFiles.forEach((material, fileIndex) => {
      if (!isImageMaterial(material)) return;
      refs.push({
        role: 'source',
        responseIndex,
        material,
        ...(sourceFiles.length > 1 ? { sourcePage: fileIndex + 1, sourcePageCount: sourceFiles.length } : {}),
      });
    });
  });
  return refs;
}

const RETRIEVAL_FALLBACK_QUERY = 'IB 中文 A 语言与文学 写作评分 评分标准 文本分析 证据';

function verifyOrLocateEvidence(content: string, evidence: EssayEvidence): EssayEvidence | null {
  if (verifyEssayEvidence(content, evidence)) return evidence;
  const located = locateEssayEvidence(content, evidence.excerpt);
  return located === null ? null : { ...evidence, paragraph: located };
}

export async function buildGradingReport(
  rawInput: GradingInput & { userId: string },
  dependencies: GradingDependencies = defaultDependencies,
  options: { previousAttempts?: number } = {},
): Promise<GradingReport> {
  const input = parseGradingInput(rawInput);
  const rubrics = getLockedRubric(input.course, GUIDE_VERSION, input.assessmentType, input.level);
  const rubricChunks = getLockedRubricChunks(input.assessmentType);
  const queryText = (parts: string[]) => parts.map((part) => part.trim()).filter(Boolean).join('\n') || RETRIEVAL_FALLBACK_QUERY;
  const queries = input.assessmentType === 'paper1'
    ? input.responses.map((response) => queryText([response.guidingQuestion, response.sourceText, response.content.slice(0, 2_000)]))
    : [queryText([input.question, input.works.join('\n'), input.content.slice(0, 2_000)])];
  const retrieval = await Promise.all(queries.map((query) => dependencies.retrieve({
    query,
    assessmentType: input.assessmentType,
    limit: 6,
    sampleLimit: 3,
  })));
  const samples = retrieval.flatMap((result) => result.samples);
  const imageRefs = collectGradingImages(input);
  const loadImage = dependencies.loadImage ?? defaultDependencies.loadImage;
  const images: GradingImageAttachment[] = await Promise.all(imageRefs.map(async (item) => {
    const loaded = await loadImage(rawInput.userId, item.material);
    if (!loaded) throw new Error('无法读取上传的图片原件，请重新上传');
    return {
      ...item,
      material: { ...item.material, mimeType: loaded.mimeType },
      bytes: loaded.bytes,
    };
  }));
  const basePrompt = buildGradingPrompt(input, rubrics, retrieval);
  let candidate;
  let lastEvidenceError: Error | undefined;
  const maxAttempts = 3;
  let attemptPrompt = basePrompt;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    candidate = parseAiGrading(
      await dependencies.generate(attemptPrompt, { ...options, previousAttempts: (options.previousAttempts ?? 0) + attempt, images }),
      input.assessmentType,
      input.level,
    );
    guardGeneratedText(JSON.stringify(candidate), samples);
    lastEvidenceError = undefined;
    for (const response of candidate.responses) {
      const responseInput = input.assessmentType === 'paper1' ? input.responses[response.responseIndex] : undefined;
      const content = input.assessmentType === 'paper1' ? responseInput?.content : input.content;
      if (content === undefined) throw new Error(`应答 ${response.responseIndex + 1} 不存在`);
      for (const criterion of response.criteria) {
        if (input.assessmentType === 'paper1' && responseInput && criterion.sourceEvidence) {
          const sourceBackedByImage = isImageMaterial(responseInput.sourceFile);
          const sourceEvidence = responseInput.sourceText.trim() ? verifyOrLocateEvidence(responseInput.sourceText, criterion.sourceEvidence) : null;
          if (sourceEvidence) criterion.sourceEvidence = sourceEvidence;
          else if (!sourceBackedByImage) {
            lastEvidenceError = new Error(
              `原文证据核验失败：应答 ${response.responseIndex + 1} 的 ${criterion.criterion} 项 sourceEvidence.excerpt「${criterion.sourceEvidence.excerpt.slice(0, 80)}」未逐字命中第 ${criterion.sourceEvidence.paragraph} 段`,
            );
          }
        }
        const essayEvidence = verifyOrLocateEvidence(content, criterion.essayEvidence);
        if (essayEvidence) {
          // 引用逐字命中其他段落时自动纠正段号，不因模型数错段落而整篇失败。
          criterion.essayEvidence = essayEvidence;
        } else {
          lastEvidenceError = new Error(
            `作文证据核验失败：应答 ${response.responseIndex + 1} 的 ${criterion.criterion} 项引用「${criterion.essayEvidence.excerpt.slice(0, 80)}」未逐字命中第 ${criterion.essayEvidence.paragraph} 段`,
          );
        }
      }
      for (const annotation of response.annotations ?? []) {
        const essayEvidence = verifyOrLocateEvidence(content, { paragraph: annotation.paragraph, excerpt: annotation.excerpt });
        if (essayEvidence) {
          annotation.paragraph = essayEvidence.paragraph;
        } else {
          lastEvidenceError = new Error(
            `逐句批注证据核验失败：应答 ${response.responseIndex + 1} 的批注「${annotation.title.slice(0, 40)}」引用「${annotation.excerpt.slice(0, 80)}」未逐字命中第 ${annotation.paragraph} 段`,
          );
        }
      }
    }
    if (input.assessmentType === 'paper1') {
      for (const suggestion of candidate.suggestions) {
        const responseInput = input.responses[suggestion.responseIndex];
        if (!responseInput || !suggestion.sourceEvidence || !suggestion.essayEvidence) continue;
        const sourceBackedByImage = isImageMaterial(responseInput.sourceFile);
        const sourceEvidence = responseInput.sourceText.trim() ? verifyOrLocateEvidence(responseInput.sourceText, suggestion.sourceEvidence) : null;
        if (sourceEvidence) suggestion.sourceEvidence = sourceEvidence;
        else if (!sourceBackedByImage) {
          lastEvidenceError = new Error(
            `原文证据核验失败：应答 ${suggestion.responseIndex + 1} 的建议 sourceEvidence.excerpt「${suggestion.sourceEvidence.excerpt.slice(0, 80)}」未逐字命中第 ${suggestion.sourceEvidence.paragraph} 段`,
          );
        }
        const essayEvidence = verifyOrLocateEvidence(responseInput.content, suggestion.essayEvidence);
        if (essayEvidence) {
          suggestion.essayEvidence = essayEvidence;
          suggestion.paragraph = essayEvidence.paragraph;
        } else {
          lastEvidenceError = new Error(
            `作文证据核验失败：应答 ${suggestion.responseIndex + 1} 的建议引用「${suggestion.essayEvidence.excerpt.slice(0, 80)}」未逐字命中第 ${suggestion.essayEvidence.paragraph} 段`,
          );
        }
      }
    }
    if (!lastEvidenceError) break;
    // 重试必须带校验反馈：同一 prompt + temperature 0 只会得到同样的失败结果。
    const retryRequirements = input.assessmentType === 'paper1'
      ? '所有 sourceEvidence.excerpt、essayEvidence.excerpt 与 annotations[].excerpt 必须分别逐字摘自该应答的 sourceText 与 content 所标注段落'
      : '所有 essayEvidence.excerpt 与 annotations[].excerpt 必须逐字摘自所标注段落的原文';
    attemptPrompt = `${basePrompt}\n\n【上次输出未通过作文证据核验】${lastEvidenceError.message}。请重新输出完整结果：${retryRequirements}，不得改写、增删字或调整标点；标注段落号前先数清材料与作文的段落顺序。`;
  }
  if (lastEvidenceError) throw lastEvidenceError;
  if (!candidate) throw new Error('评分候选未生成');

  const responses = candidate.responses.map((response) => {
    const criteria = response.criteria.map((criterion) => {
      const rubric = rubrics.find((item) => item.criterion === criterion.criterion);
      if (!rubric) throw new Error(`未知 Criterion：${criterion.criterion}`);
      return {
        criterion: criterion.criterion,
        score: criterion.score,
        maxScore: rubric.maxScore,
        reason: criterion.reason,
        strengths: criterion.strengths,
        ...(criterion.improvement ? { improvement: criterion.improvement } : {}),
        sourceEvidence: criterion.sourceEvidence,
        essayEvidence: criterion.essayEvidence,
        citations: validateCitationIds(criterion.citationIds, rubricChunks, {
          assessmentType: input.assessmentType,
          criterion: criterion.criterion,
        }),
      };
    });
    return {
      responseIndex: response.responseIndex,
      score: criteria.reduce((sum, criterion) => sum + criterion.score, 0),
      maxScore: rubrics.reduce((sum, rubric) => sum + rubric.maxScore, 0),
      criteria,
      ...(response.annotations?.length ? { annotations: response.annotations } : {}),
    };
  });

  return {
    userId: rawInput.userId,
    assessmentType: input.assessmentType,
    level: input.level,
    totalScore: responses.reduce((sum, response) => sum + response.score, 0),
    maxScore: reportMaxScore(input.assessmentType, input.level),
    responses,
    suggestions: candidate.suggestions,
    ...(candidate.overallEvaluation ? { overallEvaluation: candidate.overallEvaluation } : {}),
    nextTime: candidate.nextTime,
  };
}

export async function gradeEssay(
  input: GradingInput & { userId: string },
  dependencies: GradingDependencies = defaultDependencies,
  options: { previousAttempts?: number } = {},
): Promise<GradingReport> {
  return buildGradingReport(input, dependencies, options);
}
