export type UserErrorContext = 'grading' | 'task' | 'operation' | 'upload';

function errorDetails(error: unknown): { name: string; message: string; status: number | null; code: string | null } {
  if (typeof error !== 'object' || error === null) return { name: '', message: String(error), status: null, code: null };
  const value = error as { name?: unknown; message?: unknown; status?: unknown; statusCode?: unknown; code?: unknown };
  const status = value.status ?? value.statusCode;
  return {
    name: typeof value.name === 'string' ? value.name : '',
    message: typeof value.message === 'string' ? value.message : String(error),
    status: typeof status === 'number' ? status : null,
    code: typeof value.code === 'string' ? value.code : null,
  };
}

export function serverErrorMetadata(error: unknown): { name: string; status: number | null } {
  const { name, status } = errorDetails(error);
  return { name: name || 'Error', status };
}

export function toUserErrorMessage(error: unknown, context: UserErrorContext = 'task'): string {
  const { name, message, status, code } = errorDetails(error);
  if (code === 'PILOT_REPORT_ACCESS_REQUIRED') {
    return '当前账号未加入机构试点，无法生成新的详细报告；历史报告与免费答疑仍可使用。';
  }
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|timeout|deadline exceeded/i.test(message)) {
    return '评分超时，系统会尝试自动重试；若多次失败请稍后再试，原文已保存。';
  }
  if (/fetch failed|failed to fetch|network|ECONNREFUSED|ENOTFOUND|连接|网络/i.test(message)) {
    return '网络连接暂时不稳定，请检查网络后重试；已保存的内容不受影响。';
  }
  if ((status !== null && status >= 500) || /upstream|model|供应商|模型/i.test(message)) {
    return `${context === 'grading' ? '评分' : '任务'}服务暂时不可用，请稍后重试；已保存的内容不受影响。`;
  }
  if (/校验|验证|证据|引用|schema|parse|invalid/i.test(message)) {
    return '生成内容未通过完整性校验，请重试；你的原文与已保存内容不受影响。';
  }
  if (context === 'upload') {
    // 上传链路已在各校验点输出中文行动指引，直接透传以保持具体性。
    if (/文件格式不支持|文件为空|文件过大|不能超过|PDF.*页|读取超时|未读取到文字|提取文字超过/i.test(message)) {
      return message;
    }
    return '文件暂时无法读取，请重试或直接粘贴正文。';
  }
  if (context === 'operation') return '操作未能完成，请稍后重试；你的数据未受影响。';
  return '任务暂时无法完成，请稍后重试；已保存的内容不受影响。';
}

const STAGE_LABELS: Record<string, string> = {
  queued: '等待开始',
  pending: '等待开始',
  revision_saved: '稿件已保存',
  report_pending: '已保存稿件，等待评分',
  auto_retry: '评分较慢，正在自动重试',
  snapshot_ready: '已确认本次分析的作文范围',
  complete: '已完成',
};

export function taskStageLabel(stage: string): string {
  const observed = /^observed_(\d+)_of_(\d+)$/.exec(stage);
  if (observed) return `已阅读第 ${observed[1]}/${observed[2]} 篇作文`;
  return STAGE_LABELS[stage] ?? '任务处理中，请稍候';
}
