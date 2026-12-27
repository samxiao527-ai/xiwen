import type { MaterialPurpose, MaterialUploadResult } from './materials';

export interface MaterialFeedback {
  tone: 'success' | 'info' | 'warning';
  message: string;
}

/**
 * 把材料上传 + AI 提取结果翻译成用户下一步能做什么的反馈。
 * 提取失败或未找到时绝不暗示已自动填入。
 */
export function describeMaterialUpload(purpose: MaterialPurpose, result: MaterialUploadResult): MaterialFeedback {
  const length = result.text.length;
  if (purpose === 'source') {
    if (result.guidingQuestionStatus === 'extracted' && result.guidingQuestion) {
      return {
        tone: 'success',
        message: `已提取 ${length} 字并填入被分析原文；同时从文档中识别到引导题，已填入引导题输入框，请核对。`,
      };
    }
    if (result.guidingQuestionStatus === 'unavailable') {
      return {
        tone: 'warning',
        message: `已提取 ${length} 字并填入被分析原文；引导题自动识别暂不可用，请检查后手动填写引导题。`,
      };
    }
    return {
      tone: 'info',
      message: `已提取 ${length} 字并填入被分析原文；未在文档中识别到引导题，请手动填写引导题。`,
    };
  }
  const label = purpose === 'question' ? '所答题目' : '引导题';
  if (result.guidingQuestionStatus === 'extracted') {
    return { tone: 'success', message: `已从文档中识别${label}并填入，请核对后提交。` };
  }
  if (result.guidingQuestionStatus === 'unavailable') {
    return { tone: 'warning', message: `${label}自动识别暂不可用，请稍后重试或手动填写。` };
  }
  return { tone: 'info', message: `未能从文档中识别到明确的${label}，请手动填写或换一份文件。` };
}
