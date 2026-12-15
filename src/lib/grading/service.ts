import { reportMaxScore } from '@/lib/domain';
import { retrieveKnowledge } from '@/lib/knowledge/retrieval';
import { getLockedRubric, getLockedRubricChunks } from '@/lib/knowledge/rubrics';
import { validateCitationIds } from '@/lib/knowledge/citations';
import { guardGeneratedText } from '@/lib/knowledge/sample-guard';
import { GUIDE_VERSION } from '@/lib/domain';
import { generateGradingCandidate } from '@/lib/ai';
import { buildGradingPrompt } from './prompt';
import { verifyEssayEvidence } from './evidence';
import { parseAiGrading, parseGradingInput, type GradingInput, type GradingReport } from './schema';

export interface GradingDependencies {
  generate: (prompt: string, options?: { previousAttempts?: number }) => Promise<unknown>;
  retrieve: typeof retrieveKnowledge;
}

const defaultDependencies: GradingDependencies = {
  generate: generateGradingCandidate,
  retrieve: retrieveKnowledge,
};

export async function buildGradingReport(
  rawInput: GradingInput & { userId: string },
  dependencies: GradingDependencies = defaultDependencies,
  options: { previousAttempts?: number } = {},
): Promise<GradingReport> {
  const input = parseGradingInput(rawInput);
  const rubrics = getLockedRubric(input.course, GUIDE_VERSION, input.assessmentType, input.level);
  const rubricChunks = getLockedRubricChunks(input.assessmentType);
  const queries = input.assessmentType === 'paper1'
    ? input.responses.map((response) => `${response.guidingQuestion}\n${response.sourceText}\n${response.content.slice(0, 2_000)}`)
    : [`${input.question}\n${input.works.join('\n')}\n${input.content.slice(0, 2_000)}`];
  const retrieval = await Promise.all(queries.map((query) => dependencies.retrieve({
    query,
    assessmentType: input.assessmentType,
    limit: 6,
    sampleLimit: 3,
  })));
  const samples = retrieval.flatMap((result) => result.samples);
  const prompt = buildGradingPrompt(input, rubrics, retrieval);
  let candidate;
  let lastEvidenceError: Error | undefined;
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    candidate = parseAiGrading(
      await dependencies.generate(prompt, { ...options, previousAttempts: (options.previousAttempts ?? 0) + attempt }),
      input.assessmentType,
      input.level,
    );
    guardGeneratedText(JSON.stringify(candidate), samples);
    lastEvidenceError = undefined;
    for (const response of candidate.responses) {
      const content = input.assessmentType === 'paper1'
        ? input.responses[response.responseIndex]?.content
        : input.content;
      if (content === undefined) throw new Error(`应答 ${response.responseIndex + 1} 不存在`);
      for (const criterion of response.criteria) {
        if (!verifyEssayEvidence(content, criterion.essayEvidence)) {
          lastEvidenceError = new Error(
            `作文证据核验失败：应答 ${response.responseIndex + 1} 的 ${criterion.criterion} 项引用未逐字命中第 ${criterion.essayEvidence.paragraph} 段`,
          );
        }
      }
    }
    if (!lastEvidenceError) break;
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
