import { joinRecognizedTexts } from '@/lib/batch-upload';
import type { MaterialRef, MaterialUploadResult } from './materials';

export interface SourceMaterialState {
  sourceText: string;
  sourceFile?: MaterialRef;
  sourceFiles?: MaterialRef[];
}

export interface ContentMaterialState {
  content: string;
  contentFile?: MaterialRef;
  contentFiles?: MaterialRef[];
}

function mergeMaterials(existing: MaterialRef[], incoming: MaterialRef[]): MaterialRef[] {
  const files = [...existing];
  for (const material of incoming) {
    if (!files.some((item) => item.id === material.id)) files.push(material);
  }
  return files;
}

/** 返回按上传顺序排列的全部原文原件；旧数据只有 sourceFile 时自动归一成单元素列表。 */
export function sourceFilesOf(state: Pick<SourceMaterialState, 'sourceFile' | 'sourceFiles'>): MaterialRef[] {
  const list = state.sourceFiles?.length ? state.sourceFiles : state.sourceFile ? [state.sourceFile] : [];
  const seen = new Set<string>();
  return list.filter((material) => {
    if (seen.has(material.id)) return false;
    seen.add(material.id);
    return true;
  });
}

/** 返回按上传顺序排列的全部作文原件；旧数据只有 contentFile 时自动归一成单元素列表。 */
export function contentFilesOf(state: Pick<ContentMaterialState, 'contentFile' | 'contentFiles'> | null | undefined): MaterialRef[] {
  if (!state) return [];
  const list = state.contentFiles?.length ? state.contentFiles : state.contentFile ? [state.contentFile] : [];
  const seen = new Set<string>();
  return list.filter((material) => {
    if (seen.has(material.id)) return false;
    seen.add(material.id);
    return true;
  });
}

/** 追加作文原件列表（去重、保序）。 */
export function appendMaterials(existing: MaterialRef[], incoming: MaterialRef[]): MaterialRef[] {
  return mergeMaterials(existing, incoming);
}

/**
 * 把新上传的原文追加到已有原文之后：
 * 文字按上传顺序合并、原件全部保留，第一页继续作为 sourceFile 供报告附件与视觉输入使用。
 */
export function appendSourceUpload<T extends SourceMaterialState>(state: T, result: MaterialUploadResult): T {
  const existing = sourceFilesOf(state);
  const incoming = result.materials?.length ? result.materials : [result.material];
  const files = mergeMaterials(existing, incoming);
  const sourceText = result.text.trim()
    ? joinRecognizedTexts([state.sourceText, result.text])
    : state.sourceText;
  return {
    ...state,
    sourceText,
    sourceFile: files[0] ?? state.sourceFile,
    sourceFiles: files,
  };
}

/**
 * 把新识别出的作文文字追加到当前正文末尾，并按顺序追加作文照片原件。
 * 空正文直接填入；已有正文时不再覆盖。
 */
export function appendContentUpload<T extends ContentMaterialState>(
  state: T,
  text: string,
  materials: MaterialRef[],
): T {
  const existing = contentFilesOf(state);
  const files = mergeMaterials(existing, materials);
  const content = text.trim()
    ? joinRecognizedTexts([state.content, text])
    : state.content;
  return {
    ...state,
    content,
    contentFile: files[0] ?? state.contentFile,
    ...(files.length ? { contentFiles: files } : {}),
  };
}
