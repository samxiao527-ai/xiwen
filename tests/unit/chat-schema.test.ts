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
});
