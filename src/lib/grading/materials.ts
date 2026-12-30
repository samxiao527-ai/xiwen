import { z } from 'zod';

// 引导题 / 被分析原文 / Paper 2 所答题目 / 详细报告作文正文的原件上传用途。
export const MATERIAL_PURPOSES = ['source', 'guiding', 'question', 'essay'] as const;
export type MaterialPurpose = (typeof MATERIAL_PURPOSES)[number];

export function isMaterialPurpose(value: unknown): value is MaterialPurpose {
  return typeof value === 'string' && (MATERIAL_PURPOSES as readonly string[]).includes(value);
}

// 随 GradingInput 一起保存的原件引用；原件字节存放在私有存储桶，报告中通过本人鉴权路由回看。
export const materialRefSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  size: z.number().int().positive().max(10 * 1024 * 1024),
});
export type MaterialRef = z.infer<typeof materialRefSchema>;

export const MATERIAL_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
] as const;

const EXTENSION_MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

// 以扩展名和嗅探到的真实类型为准，不信任浏览器声明的 file.type。
export function resolveMaterialMimeType(fileName: string, declaredType = ''): string {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_MIME_TYPES[extension] ?? (declaredType || 'application/octet-stream');
}

export function isImageMaterial(material?: Pick<MaterialRef, 'mimeType'> | null): boolean {
  return Boolean(material?.mimeType.startsWith('image/'));
}

export function isInlineMaterial(mimeType: string): boolean {
  return mimeType === 'application/pdf' || mimeType.startsWith('image/');
}

export function formatMaterialSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type GuidingQuestionStatus = 'extracted' | 'not_found' | 'unavailable';

export interface MaterialUploadResult {
  material: MaterialRef;
  text: string;
  guidingQuestion: string | null;
  guidingQuestionStatus: GuidingQuestionStatus;
  /** 一次上传多个文件时，按顺序保留全部新原件；单文件上传时可省略。 */
  materials?: MaterialRef[];
}
