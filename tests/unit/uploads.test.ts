import { describe, expect, it } from 'vitest';
import { extractUploadedText, validateUpload } from '@/lib/uploads';

describe('作文上传', () => {
  it('读取 UTF-8 纯文本并保留中文', async () => {
    const file = new File(['第一段分析。\n\n第二段评价。'], '作文.txt', { type: 'text/plain' });
    await expect(extractUploadedText(file)).resolves.toBe('第一段分析。\n\n第二段评价。');
  });

  it('拒绝不支持的格式和空文件', () => {
    expect(() => validateUpload(new File(['x'], 'essay.exe'))).toThrow('格式');
    expect(() => validateUpload(new File([], 'essay.txt'))).toThrow('空');
  });

  it('拒绝超过 5 MiB 的文件', () => {
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'essay.pdf');
    expect(() => validateUpload(file)).toThrow('5 MiB');
  });

  it('拒绝超过聊天附件上限的提取文本', async () => {
    const file = new File(['文'.repeat(30_001)], 'essay.txt', { type: 'text/plain' });
    await expect(extractUploadedText(file)).rejects.toThrow('30,000');
  });
});
