import type { MaterialPurpose, MaterialUploadResult } from './materials';

export interface MaterialFeedback {
  tone: 'success' | 'info' | 'warning';
  message: string;
}

/**
 * 把材料上传 + AI 提取结果翻译成用户下一步能做什么的反馈。
 * 只陈述真实结果与必要动作；提取失败或未找到时绝不暗示已自动填入。
 */
export function describeMaterialUpload(purpose: MaterialPurpose, result: MaterialUploadResult): MaterialFeedback {
  const length = result.text.length;
  if (purpose === 'source') {
    if (result.guidingQuestionStatus === 'extracted' && result.guidingQuestion) {
      return { tone: 'success', message: `已提取 ${length} 字` };
    }
    if (result.guidingQuestionStatus === 'unavailable') {
      return { tone: 'warning', message: `已提取 ${length} 字，引导题识别暂不可用，请手动填写` };
    }
    return { tone: 'info', message: `已提取 ${length} 字，未识别到引导题，请手动填写` };
  }
  const label = purpose === 'question' ? '所答题目' : '引导题';
  if (result.guidingQuestionStatus === 'extracted') {
    return { tone: 'success', message: `已填入${label}` };
  }
  if (result.guidingQuestionStatus === 'unavailable') {
    return { tone: 'warning', message: `${label}识别暂不可用，请手动填写` };
  }
  return { tone: 'info', message: `未识别到${label}，请手动填写` };
}
