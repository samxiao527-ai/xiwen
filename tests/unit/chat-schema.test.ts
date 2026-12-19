import { describe, expect, it } from 'vitest';
import { chatRequestSchema } from '@/lib/chat/schema';

describe('chatRequestSchema', () => {
  it('只上传附件、不输入文字也可以发送', () => {
    const parsed = chatRequestSchema.parse({
      content: '',
      attachments: [{ filename: '作文.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sizeBytes: 1024, text: '正文' }],
    });
    expect(parsed.content).toBe('');
    expect(parsed.attachments).toHaveLength(1);
  });

  it('正文与附件都为空时拒绝', () => {
    const result = chatRequestSchema.safeParse({ content: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('消息不能为空');
    }
  });

  it('纯空白正文等同于空正文', () => {
    expect(chatRequestSchema.safeParse({ content: '   ' }).success).toBe(false);
  });

  it('正常文字消息不受影响', () => {
    const parsed = chatRequestSchema.parse({ content: '帮我批改这篇 Paper 1，SL。' });
    expect(parsed.content).toBe('帮我批改这篇 Paper 1，SL。');
  });

  it('接受 Paper 1 应答整体与具体锚点反思', () => {
    const base = {
      contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' },
      content: '我认为这里主要是在对比人物态度。',
      clientRequestId: 'reflection-request-1',
    };
    expect(chatRequestSchema.parse({
      ...base,
      reflection: { responseIndex: 1 },
    }).reflection).toEqual({ responseIndex: 1 });
    expect(chatRequestSchema.parse({
      ...base,
      reflection: { responseIndex: 1, anchorId: 'evidence:1:A:0' },
    }).reflection).toEqual({ responseIndex: 1, anchorId: 'evidence:1:A:0' });
  });

  it.each([
    ['缺少报告上下文', { contextObject: undefined, reflection: { responseIndex: 0 } }],
    ['报告上下文不是 report', { contextObject: { type: 'essay', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 } }],
    ['缺少 clientRequestId', { contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 }, clientRequestId: undefined }],
    ['携带附件', { contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 }, clientRequestId: 'r1', attachments: [{ filename: '作文.txt', mimeType: 'text/plain', sizeBytes: 10 }] }],
    ['携带确认操作', { contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 }, clientRequestId: 'r1', confirmation: { id: 'delete-1', accept: true } }],
    ['正文少于两个字', { contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 }, clientRequestId: 'r1', content: '好' }],
    ['正文超过一千字', { contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' }, reflection: { responseIndex: 0 }, clientRequestId: 'r1', content: '问'.repeat(1_001) }],
  ])('反思请求拒绝%s', (_label, override) => {
    expect(chatRequestSchema.safeParse({
      contextObject: { type: 'report', id: '11111111-1111-4111-8111-111111111111' },
      reflection: { responseIndex: 0 },
      content: '这是我的判断。',
      clientRequestId: 'reflection-request-2',
      ...override,
    }).success).toBe(false);
  });
});
