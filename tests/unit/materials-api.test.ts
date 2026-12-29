import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  extractGuiding: vi.fn(),
  extractUploadedText: vi.fn(),
  validateUpload: vi.fn(),
  saveMaterial: vi.fn(),
  readMaterial: vi.fn(),
  createAdmin: vi.fn(() => ({ admin: true })),
}));

vi.mock('@/lib/auth', () => {
  class UnauthorizedError extends Error {}
  return { UnauthorizedError, requireUser: mocks.requireUser };
});
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: mocks.createAdmin }));
vi.mock('@/lib/ai', () => ({ extractGuidingQuestionFromText: mocks.extractGuiding }));
vi.mock('@/lib/uploads', () => ({
  extractUploadedText: mocks.extractUploadedText,
  validateUpload: mocks.validateUpload,
}));
vi.mock('@/lib/material-store', () => {
  class MaterialStorageError extends Error {
    constructor() {
      super('原件保存失败，请稍后重试');
      this.name = 'MaterialStorageError';
    }
  }
  return { MaterialStorageError, saveMaterial: mocks.saveMaterial, readMaterial: mocks.readMaterial };
});

import { POST as uploadMaterialRoute } from '@/app/api/materials/route';
import { GET as getMaterialRoute } from '@/app/api/materials/[id]/route';
import { UnauthorizedError } from '@/lib/auth';
import { MaterialStorageError } from '@/lib/material-store';

const MATERIAL_ID = '11111111-1111-4111-8111-111111111111';
const material = { id: MATERIAL_ID, name: '广告原文.png', mimeType: 'image/png', size: 2048 };

function materialRequest(file: File | null, purpose: string | null): Request {
  const form = new FormData();
  if (file) form.set('file', file);
  if (purpose !== null) form.set('purpose', purpose);
  return new Request('http://localhost/api/materials', { method: 'POST', body: form });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireUser.mockResolvedValue({ id: 'user-1', email: 'student@example.test' });
  mocks.extractUploadedText.mockResolvedValue('引导题：广告如何吸引读者？\n\n一则广告的正文。');
  mocks.saveMaterial.mockResolvedValue(material);
  mocks.extractGuiding.mockResolvedValue({ guidingQuestion: '广告如何吸引读者？', status: 'extracted' });
  mocks.createAdmin.mockReturnValue({ admin: true });
});

describe('POST /api/materials 材料上传', () => {
  it('保存原件、提取文字并由 AI 从原文文档中识别引导题', async () => {
    const file = new File(['引导题：广告如何吸引读者？\n\n一则广告的正文。'], '广告原文.txt', { type: 'text/plain' });
    const response = await uploadMaterialRoute(materialRequest(file, 'source'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      material,
      text: '引导题：广告如何吸引读者？\n\n一则广告的正文。',
      guidingQuestion: '广告如何吸引读者？',
      guidingQuestionStatus: 'extracted',
    });
    const uploadedFile = expect.objectContaining({ name: '广告原文.txt', type: 'text/plain', size: file.size });
    expect(mocks.validateUpload).toHaveBeenCalledWith(uploadedFile);
    expect(mocks.extractUploadedText).toHaveBeenCalledWith(uploadedFile);
    expect(mocks.saveMaterial).toHaveBeenCalledWith(
      { admin: true },
      'user-1',
      expect.objectContaining({ name: '广告原文.txt', mimeType: 'text/plain', size: file.size }),
    );
    expect(mocks.saveMaterial.mock.calls[0][2].bytes).toBeInstanceOf(Uint8Array);
    expect(mocks.extractGuiding).toHaveBeenCalledWith('引导题：广告如何吸引读者？\n\n一则广告的正文。', 'source');
  });

  it.each(['guiding', 'question'] as const)('用途 %s 同样保存原件并调用 AI 提取', async (purpose) => {
    mocks.extractGuiding.mockResolvedValue({ guidingQuestion: '比较两位作者如何表现孤独。', status: 'extracted' });
    const file = new File(['比较两位作者如何表现孤独。'], '题目.png', { type: 'image/png' });
    const response = await uploadMaterialRoute(materialRequest(file, purpose));
    expect(response.status).toBe(200);
    expect((await response.json()).guidingQuestion).toBe('比较两位作者如何表现孤独。');
    expect(mocks.extractGuiding).toHaveBeenCalledWith(expect.any(String), purpose);
  });

  it('学生作文图片优先用客户端 OCR 压缩副本提取文字，但仍保存原始文件字节', async () => {
    const original = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])], '广告原文.png', { type: 'image/png' });
    const ocr = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9])], '广告原文.jpg', { type: 'image/jpeg' });
    const form = new FormData();
    form.set('file', original);
    form.set('ocrFile', ocr);
    form.set('purpose', 'essay');
    const response = await uploadMaterialRoute(new Request('http://localhost/api/materials', { method: 'POST', body: form }));
    expect(response.status).toBe(200);
    expect(mocks.extractUploadedText).toHaveBeenCalledWith(expect.objectContaining({ name: '广告原文.jpg', type: 'image/jpeg', size: ocr.size }));
    const saved = mocks.saveMaterial.mock.calls[0][2];
    expect(saved.name).toBe('广告原文.png');
    expect(saved.mimeType).toBe('image/png');
    expect(Array.from(saved.bytes)).toEqual(Array.from(new Uint8Array(await original.arrayBuffer())));
  });

  it('AI 识别不可用时仍返回已保存原件与文字，由前端提示手动填写', async () => {
    mocks.extractGuiding.mockResolvedValue({ guidingQuestion: null, status: 'unavailable' });
    const response = await uploadMaterialRoute(materialRequest(new File(['只有广告文案，没有题目。'], '广告.txt', { type: 'text/plain' }), 'source'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ material, guidingQuestion: null, guidingQuestionStatus: 'unavailable' });
    expect(mocks.saveMaterial).toHaveBeenCalledTimes(1);
  });

  it('拒绝缺少文件、非法用途与未登录请求', async () => {
    expect((await uploadMaterialRoute(materialRequest(null, 'source'))).status).toBe(400);
    expect((await uploadMaterialRoute(materialRequest(new File(['x'], 'a.txt'), 'essay'))).status).toBe(400);
    expect(mocks.saveMaterial).not.toHaveBeenCalled();

    mocks.requireUser.mockRejectedValue(new UnauthorizedError('未登录'));
    expect((await uploadMaterialRoute(materialRequest(new File(['x'], 'a.txt'), 'source'))).status).toBe(401);
  });

  it('原文是照片时只保存原件，完全不调用 OCR 或引导题文字提取', async () => {
    const png = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], '原文照片.png', { type: 'image/png' });
    const response = await uploadMaterialRoute(materialRequest(png, 'source'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      material,
      text: '',
      guidingQuestion: null,
      guidingQuestionStatus: 'unavailable',
    });
    expect(mocks.saveMaterial).toHaveBeenCalledTimes(1);
    expect(mocks.extractUploadedText).not.toHaveBeenCalled();
    expect(mocks.extractGuiding).not.toHaveBeenCalled();
  });

  it('非图片原文仍走文字提取与引导题抽取', async () => {
    const response = await uploadMaterialRoute(materialRequest(new File(['引导题：广告如何吸引读者？\n\n一则广告的正文。'], '原文.txt', { type: 'text/plain' }), 'source'));
    expect(response.status).toBe(200);
    expect(mocks.extractUploadedText).toHaveBeenCalledTimes(1);
    expect(mocks.extractGuiding).toHaveBeenCalledWith('引导题：广告如何吸引读者？\n\n一则广告的正文。', 'source');
  });

  it('作文正文图片 OCR 失败时返回错误且不保存半成品', async () => {
    mocks.extractUploadedText.mockRejectedValue(new Error('未读取到文字；请换一张清晰的图片'));
    const png = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], '作文照片.png', { type: 'image/png' });
    const response = await uploadMaterialRoute(materialRequest(png, 'essay'));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('未读取到文字');
    expect(mocks.saveMaterial).not.toHaveBeenCalled();
  });

  it('作文正文图片识别成功时不提取引导题', async () => {
    mocks.extractUploadedText.mockResolvedValue('第一段作文正文，足以用于批改。');
    const png = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], '作文照片.png', { type: 'image/png' });
    const response = await uploadMaterialRoute(materialRequest(png, 'essay'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      material,
      text: '第一段作文正文，足以用于批改。',
      guidingQuestion: null,
      guidingQuestionStatus: 'not_found',
    });
    expect(mocks.saveMaterial).toHaveBeenCalledTimes(1);
    expect(mocks.extractGuiding).not.toHaveBeenCalled();
  });

  it('作文正文上传拒绝非图片文件', async () => {
    const response = await uploadMaterialRoute(materialRequest(new File(['足够长的作文正文内容。'], '作文.txt', { type: 'text/plain' }), 'essay'));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('图片');
    expect(mocks.saveMaterial).not.toHaveBeenCalled();
  });

  it('提取失败返回可执行的用户指引，且不保存半成品', async () => {
    mocks.extractUploadedText.mockRejectedValue(new Error('未读取到文字；PDF 可能是扫描件，请粘贴作文正文或上传清晰图片'));
    const response = await uploadMaterialRoute(materialRequest(new File(['x'], 'scan.pdf', { type: 'application/pdf' }), 'source'));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('到对应输入框');
    expect(mocks.saveMaterial).not.toHaveBeenCalled();
    expect(mocks.extractGuiding).not.toHaveBeenCalled();
  });

  it('原件保存失败返回 503 而非假装上传成功', async () => {
    mocks.saveMaterial.mockRejectedValue(new MaterialStorageError());
    const response = await uploadMaterialRoute(materialRequest(new File(['正文内容足够长。'], 'a.txt', { type: 'text/plain' }), 'source'));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('原件保存失败');
  });
});

describe('GET /api/materials/[id] 原件回看', () => {
  const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);

  it('图片原件内联返回并禁止嗅探类型', async () => {
    mocks.readMaterial.mockResolvedValue({ ...material, bytes });
    const response = await getMaterialRoute(new Request(`http://localhost/api/materials/${MATERIAL_ID}`), {
      params: Promise.resolve({ id: MATERIAL_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.readMaterial).toHaveBeenCalledWith({ admin: true }, 'user-1', MATERIAL_ID);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-disposition')).toContain('inline');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual(Array.from(bytes));
  });

  it('Word 原件按附件下载，避免浏览器内联执行', async () => {
    mocks.readMaterial.mockResolvedValue({
      ...material,
      name: '所答题目.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: Uint8Array.from([0x50, 0x4b]),
    });
    const response = await getMaterialRoute(new Request('http://localhost/api/materials/x'), {
      params: Promise.resolve({ id: MATERIAL_ID }),
    });
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('content-disposition')).toContain('attachment');
  });

  it('非法 ID、无权访问与未登录分别返回 404 / 404 / 401', async () => {
    const invalid = await getMaterialRoute(new Request('http://localhost/api/materials/x'), {
      params: Promise.resolve({ id: '../../secret' }),
    });
    expect(invalid.status).toBe(404);
    expect(mocks.readMaterial).not.toHaveBeenCalled();

    mocks.readMaterial.mockResolvedValue(null);
    const missing = await getMaterialRoute(new Request('http://localhost/api/materials/x'), {
      params: Promise.resolve({ id: MATERIAL_ID }),
    });
    expect(missing.status).toBe(404);

    mocks.requireUser.mockRejectedValue(new UnauthorizedError('未登录'));
    const unauthorized = await getMaterialRoute(new Request('http://localhost/api/materials/x'), {
      params: Promise.resolve({ id: MATERIAL_ID }),
    });
    expect(unauthorized.status).toBe(401);
  });
});
