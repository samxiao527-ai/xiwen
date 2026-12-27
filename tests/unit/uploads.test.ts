import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  extractImage: vi.fn(),
  getDocumentProxy: vi.fn(),
  extractPdf: vi.fn(),
  extractDocx: vi.fn(),
  renderPageAsImage: vi.fn(),
}));

vi.mock('@/lib/ai', () => ({ extractTextFromImage: mocks.extractImage }));
vi.mock('unpdf', () => ({ getDocumentProxy: mocks.getDocumentProxy, extractText: mocks.extractPdf, renderPageAsImage: mocks.renderPageAsImage }));
vi.mock('mammoth', () => ({ default: { extractRawText: mocks.extractDocx } }));

import { extractUploadedText, validateUpload } from '@/lib/uploads';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const ZIP = [0x50, 0x4b, 0x03, 0x04, 0, 0];

function binaryFile(name: string, bytes: readonly number[], type = 'application/octet-stream'): File {
  return new File([Uint8Array.from(bytes)], name, { type });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.extractImage.mockResolvedValue('图片正文');
  mocks.getDocumentProxy.mockResolvedValue({ numPages: 1 });
  mocks.extractPdf.mockResolvedValue({ text: 'PDF 正文' });
  mocks.extractDocx.mockResolvedValue({ value: 'DOCX 正文' });
});

describe('作文上传', () => {
  it('读取 UTF-8 纯文本并保留中文', async () => {
    const file = new File(['第一段分析。\n\n第二段评价。'], '作文.txt', { type: 'text/plain' });
    await expect(extractUploadedText(file)).resolves.toBe('第一段分析。\n\n第二段评价。');
  });

  it('将 GBK 字节按中文原文解码', async () => {
    const file = binaryFile('gbk.txt', [0xd6, 0xd0, 0xce, 0xc4], 'text/plain');
    await expect(extractUploadedText(file)).resolves.toBe('中文');
  });

  it.each([
    ['中文', [0xd6, 0xd0, 0xce, 0xc4]],
    ['小时', [0xd0, 0xa1, 0xca, 0xb1]],
  ])('将同时可被 UTF-8 解码的 GBK 字节按中文原文解码：%s', async (expected, bytes) => {
    await expect(extractUploadedText(binaryFile('gbk.txt', bytes, 'text/plain'))).resolves.toBe(expected);
  });

  it.each([
    ['UTF-16LE', [0x2d, 0x4e, 0x87, 0x65], '中文'],
    ['UTF-16BE', [0x4e, 0x2d, 0x65, 0x87], '中文'],
    ['UTF-16LE', [0x7d, 0x59, 0x66, 0x5b], '好学'],
  ])('解码无 BOM 的 %s：%s', async (_label, bytes, expected) => {
    await expect(extractUploadedText(binaryFile('utf16.txt', bytes, 'text/plain'))).resolves.toBe(expected);
  });

  it('不把无 BOM 的英文 UTF-8 误判为 UTF-16', async () => {
    await expect(extractUploadedText(new File(['Hello world!'], 'essay.txt', { type: 'text/plain' })))
      .resolves.toBe('Hello world!');
  });

  it('不把无 BOM 的英文 Markdown UTF-8 误判为 UTF-16', async () => {
    await expect(extractUploadedText(new File(['# Hello world!'], 'essay.md', { type: 'text/plain' })))
      .resolves.toBe('# Hello world!');
  });

  it('不把无空格的无 BOM 英文 UTF-8 误判为 UTF-16', async () => {
    await expect(extractUploadedText(new File(['HelloWorld'], 'essay.txt', { type: 'text/plain' })))
      .resolves.toBe('HelloWorld');
  });

  it('解码无 BOM 的 UTF-16LE 多字中文，不被 ASCII 乱码候选抢走', async () => {
    // 「天地之中」的 UTF-16LE 字节，可被 UTF-8 误解码为紧凑 ASCII 乱码
    await expect(extractUploadedText(binaryFile('utf16.txt', [0x29, 0x59, 0x30, 0x57, 0x4b, 0x4e, 0x2d, 0x4e], 'text/plain')))
      .resolves.toBe('天地之中');
  });

  it('解码无 BOM 的 UTF-16LE「你住」，不被含元音的乱码候选抢走', async () => {
    // 「你住」的 UTF-16LE 字节，可被 UTF-8 误解码为 "`OOO"
    await expect(extractUploadedText(binaryFile('utf16.txt', [0x60, 0x4f, 0x4f, 0x4f], 'text/plain')))
      .resolves.toBe('你住');
  });

  it('解码无 BOM 的 UTF-16LE 长句中文，不被含辅音的乱码候选抢走', async () => {
    // 「你住在天地之中」的 UTF-16LE 字节，可被 UTF-8 误解码为 "`OOO(W)Y0WKN-N"
    await expect(extractUploadedText(binaryFile('utf16.txt', [
      0x60, 0x4f, 0x4f, 0x4f, 0x28, 0x57, 0x29, 0x59, 0x30, 0x57, 0x4b, 0x4e, 0x2d, 0x4e,
    ], 'text/plain'))).resolves.toBe('你住在天地之中');
  });

  it.each([
    ['UTF-8', [0xef, 0xbb, 0xbf, 0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87]],
    ['UTF-16LE', [0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65]],
    ['UTF-16BE', [0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87]],
  ])('解码带 BOM 的 %s', async (_label, bytes) => {
    await expect(extractUploadedText(binaryFile('bom.txt', bytes, 'text/plain'))).resolves.toBe('中文');
  });

  it('每个提取器统一换行符后再 trim', async () => {
    const source = '  第一段\r\n第二段\r第三段  ';
    const expected = '第一段\n第二段\n第三段';
    mocks.extractDocx.mockResolvedValue({ value: source });
    mocks.extractPdf.mockResolvedValue({ text: source });
    mocks.extractImage.mockResolvedValue(source);

    await expect(extractUploadedText(new File([source], 'essay.txt'))).resolves.toBe(expected);
    await expect(extractUploadedText(new File([source], 'essay.md'))).resolves.toBe(expected);
    await expect(extractUploadedText(binaryFile('essay.docx', ZIP))).resolves.toBe(expected);
    await expect(extractUploadedText(binaryFile('essay.pdf', PDF))).resolves.toBe(expected);
    await expect(extractUploadedText(binaryFile('essay.png', PNG, 'image/png'))).resolves.toBe(expected);
  });

  it('TXT/MD 拒绝所有已知的二进制文件签名', async () => {
    const signatures = [
      ['PNG', PNG], ['JPEG', JPEG], ['GIF', GIF], ['WEBP', WEBP], ['PDF', PDF], ['ZIP', ZIP],
    ] as const;
    for (const [label, bytes] of signatures) {
      await expect(
        extractUploadedText(binaryFile('disguised.txt', bytes, 'text/plain')),
        label,
      ).rejects.toThrow('文件内容与扩展名不匹配');
    }
  });

  it('PDF 伪装成 JPG 时在 OCR 前拒绝', async () => {
    const file = binaryFile('disguised.jpg', PDF, 'image/jpeg');
    await expect(extractUploadedText(file)).rejects.toThrow('文件内容与扩展名不匹配');
    expect(mocks.extractImage).not.toHaveBeenCalled();
  });

  it('空提取结果按文件类型给出明确提示', async () => {
    mocks.extractDocx.mockResolvedValue({ value: '' });
    mocks.extractPdf.mockResolvedValue({ text: '' });
    mocks.extractImage.mockResolvedValue('');

    await expect(extractUploadedText(new File([' \r\n '], 'empty.txt'))).rejects.toThrow('TXT/MD');
    await expect(extractUploadedText(binaryFile('empty.docx', ZIP))).rejects.toThrow('DOCX');
    await expect(extractUploadedText(binaryFile('empty.pdf', PDF))).rejects.toThrow(/PDF.*扫描/);
    await expect(extractUploadedText(binaryFile('empty.png', PNG, 'image/png'))).rejects.toThrow('清晰的图片');
  });

  it('无法解码的文本给出用户可理解的错误', async () => {
    const file = binaryFile('broken.txt', [0xff, 0xff, 0xff], 'text/plain');
    await expect(extractUploadedText(file)).rejects.toThrow('文本编码无法识别');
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
