import { describe, expect, it } from 'vitest';
import { serverErrorMetadata, taskStageLabel, toUserErrorMessage } from '@/lib/ui-errors';

describe('用户可见中文错误', () => {
  it('超时引导自动重试并说明原文已保存', () => {
    const message = toUserErrorMessage(new DOMException('The operation timed out', 'TimeoutError'), 'grading');
    expect(message).toContain('评分超时');
    expect(message).toContain('自动重试');
    expect(message).toContain('原文已保存');
    expect(message).not.toContain('timed out');
  });

  it.each([
    'fetch failed',
    'Failed to fetch',
    'NetworkError when attempting to fetch a resource.',
  ])('网络错误引导检查连接：%s', (browserMessage) => {
    const message = toUserErrorMessage(new TypeError(browserMessage), 'task');
    expect(message).toContain('网络');
    expect(message).toContain('重试');
    expect(message).not.toContain('fetch');
  });

  it('模型 5xx 不暴露供应商原文', () => {
    const message = toUserErrorMessage(Object.assign(new Error('DeepSeek upstream 503'), { status: 503 }), 'grading');
    expect(message).toContain('服务暂时不可用');
    expect(message).toContain('稍后');
    expect(message).not.toContain('DeepSeek');
    expect(message).not.toContain('503');
  });

  it('生成校验失败给出可重试的中文解释', () => {
    const message = toUserErrorMessage(new Error('作文证据核验失败：引用未命中'), 'grading');
    expect(message).toContain('完整性校验');
    expect(message).toContain('重试');
  });

  it('未知英文异常和内部标识不会原样展示', () => {
    const message = toUserErrorMessage(new Error('report_pending: unexpected token <html>'), 'task');
    expect(message).toBe('任务暂时无法完成，请稍后重试；已保存的内容不受影响。');
  });

  it('试点权限错误说明新报告受限并保留历史报告与答疑，且不称答疑免费', () => {
    const cause = Object.assign(new Error('denied'), { status: 403, code: 'PILOT_REPORT_ACCESS_REQUIRED' });
    const message = toUserErrorMessage(cause, 'grading');
    expect(message).toContain('机构试点');
    expect(message).toContain('历史报告');
    expect(message).toContain('历史报告与答疑仍可使用');
    expect(message).not.toContain('免费');
    expect(message).not.toMatch(/99|699|购买|退款/);
  });
});

describe('服务端安全日志元数据', () => {
  it('只保留错误名和状态码，不记录 prompt、请求体或学生原文', () => {
    const error = Object.assign(new Error('upstream failed'), {
      name: 'AI_APICallError', status: 500,
      requestBodyValues: { prompt: '学生原文秘密' }, responseBody: '学生原文秘密',
    });
    const metadata = serverErrorMetadata(error);
    expect(metadata).toEqual({ name: 'AI_APICallError', status: 500 });
    expect(JSON.stringify(metadata)).not.toContain('学生原文秘密');
  });
});

describe('任务阶段中文名', () => {
  it.each([
    ['queued', '等待开始'],
    ['report_pending', '已保存稿件，等待评分'],
    ['auto_retry', '评分较慢，正在自动重试'],
    ['revision_saved', '稿件已保存'],
    ['snapshot_ready', '已确认本次分析的作文范围'],
    ['complete', '已完成'],
  ])('%s 映射为中文', (stage, expected) => {
    expect(taskStageLabel(stage)).toBe(expected);
  });

  it('保留阅读进度并隐藏未知内部阶段', () => {
    expect(taskStageLabel('observed_2_of_5')).toBe('已阅读第 2/5 篇作文');
    expect(taskStageLabel('report_pending_legacy')).toBe('任务处理中，请稍候');
  });
});
