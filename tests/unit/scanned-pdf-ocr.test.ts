import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDocumentProxy: vi.fn(),
  extractPdf: vi.fn(),
  extractImage: vi.fn(),
  renderPageAsImage: vi.fn(),
}));

vi.mock('unpdf', () => ({
  getDocumentProxy: mocks.getDocumentProxy,
  extractText: mocks.extractPdf,
  renderPageAsImage: mocks.renderPageAsImage,
}));
vi.mock('@/lib/ai', () => ({ extractTextFromImage: mocks.extractImage }));
vi.mock('mammoth', () => ({ default: { extractRawText: vi.fn() } }));

import { extractUploadedText } from '@/lib/uploads';

const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const scanPdf = () => new File([PDF], '扫描件.pdf', { type: 'application/pdf' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getDocumentProxy.mockResolvedValue({ numPages: 2 });
  mocks.extractPdf.mockResolvedValue({ text: '' });
  mocks.renderPageAsImage.mockResolvedValue(Uint8Array.from([1, 2, 3]));
});

describe('扫描版 PDF 多模态 OCR', () => {
  it('PDF 没有文字层时逐页渲染为图片并交给视觉模型 OCR', async () => {
    mocks.extractImage.mockResolvedValueOnce('第一页：广告文案与引导题').mockResolvedValueOnce('第二页：补充材料');
    await expect(extractUploadedText(scanPdf())).resolves.toBe('第一页：广告文案与引导题\n\n第二页：补充材料');
    expect(mocks.renderPageAsImage).toHaveBeenCalledTimes(2);
    expect(mocks.renderPageAsImage.mock.calls[0][1]).toBe(1);
    expect(mocks.renderPageAsImage.mock.calls[0][2]).toMatchObject({ format: 'jpeg', scale: 1.6, canvasImport: expect.any(Function) });
    expect(mocks.renderPageAsImage.mock.calls[1][1]).toBe(2);
    expect(mocks.extractImage).toHaveBeenNthCalledWith(1, Uint8Array.from([1, 2, 3]), 'image/jpeg');
  });

  it('有文字层的 PDF 不触发扫描件 OCR，避免多余模型调用', async () => {
    mocks.extractPdf.mockResolvedValue({ text: '普通 PDF 正文' });
    await expect(extractUploadedText(scanPdf())).resolves.toBe('普通 PDF 正文');
    expect(mocks.renderPageAsImage).not.toHaveBeenCalled();
    expect(mocks.extractImage).not.toHaveBeenCalled();
  });

  it('扫描件超过 10 页时提示拆分，不无上限调用模型', async () => {
    mocks.getDocumentProxy.mockResolvedValue({ numPages: 11 });
    await expect(extractUploadedText(scanPdf())).rejects.toThrow('超过 10 页');
    expect(mocks.renderPageAsImage).not.toHaveBeenCalled();
  });

  it('OCR 模型失败时给出可重试、可改用图片的上传指引', async () => {
    mocks.extractImage.mockRejectedValue(new Error('provider unavailable'));
    await expect(extractUploadedText(scanPdf())).rejects.toThrow('扫描版 PDF 的文字识别暂时失败');
  });

  it('渲染结果全部为空时沿用 PDF 扫描件提示', async () => {
    mocks.renderPageAsImage.mockResolvedValue(undefined);
    await expect(extractUploadedText(scanPdf())).rejects.toThrow(/PDF.*扫描/);
  });
});
