import { joinRecognizedTexts } from '@/lib/batch-upload';
import type { MaterialPurpose, MaterialUploadResult } from './materials';

/**
 * 把同一栏多个文件的原件识别结果聚合成一份：文字按顺序合并，报告附件仍取第一份成功识别的原件。
 * 引导题/所答题目栏以提取出的题目为字段值；被分析原文栏的引导题只取第一份提取到的结果。
 */
export function aggregateMaterialUploads(
  purpose: MaterialPurpose,
  results: MaterialUploadResult[],
): MaterialUploadResult {
  const first = results[0];
  if (!first) throw new Error('没有可用的识别结果');

  const text = joinRecognizedTexts(results.map((result) => result.text));
  const materials = results.map((result) => result.material);
  const extractedQuestions = results
    .filter((result) => result.guidingQuestionStatus === 'extracted' && result.guidingQuestion)
    .map((result) => result.guidingQuestion!.trim())
    .filter(Boolean);
  const unavailable = results.some((result) => result.guidingQuestionStatus === 'unavailable');

  if (purpose === 'guiding' || purpose === 'question') {
    const guidingQuestion = extractedQuestions.length > 0 ? extractedQuestions.join('\n') : null;
    return {
      material: first.material,
      ...(materials.length > 1 ? { materials } : {}),
      text,
      guidingQuestion,
      guidingQuestionStatus: guidingQuestion ? 'extracted' : unavailable ? 'unavailable' : 'not_found',
    };
  }

  const guidingQuestion = extractedQuestions[0] ?? null;
  return {
    material: first.material,
    ...(materials.length > 1 ? { materials } : {}),
    text,
    guidingQuestion,
    guidingQuestionStatus: guidingQuestion ? 'extracted' : unavailable ? 'unavailable' : 'not_found',
  };
}
