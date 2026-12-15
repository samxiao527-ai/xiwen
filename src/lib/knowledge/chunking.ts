import type { KnowledgeChunk, KnowledgeKind } from './types';

export interface OcrPage {
  page: number;
  text: string;
  confidence: number;
}

interface ChunkOptions {
  sourceId: string;
  kind: KnowledgeKind;
  maxCharacters?: number;
}

export function chunkOcrPages(pages: OcrPage[], options: ChunkOptions): KnowledgeChunk[] {
  const maxCharacters = options.maxCharacters ?? 900;
  const chunks: KnowledgeChunk[] = [];

  for (const page of pages) {
    const text = page.text.replace(/\r/g, '').trim();
    if (!text) continue;
    const pieces = splitText(text, maxCharacters);
    pieces.forEach((piece, index) => {
      chunks.push({
        id: `${options.sourceId}-p${String(page.page).padStart(3, '0')}-c${String(index + 1).padStart(2, '0')}`,
        sourceId: options.sourceId,
        text: piece,
        pageStart: page.page,
        pageEnd: page.page,
        chapter: `PDF 第 ${page.page} 页`,
        tags: [],
        kind: options.kind,
        active: true,
      });
    });
  }

  return chunks;
}

function splitText(text: string, maxCharacters: number): string[] {
  const paragraphs = text.split(/\n{2,}/);
  const result: string[] = [];
  let current = '';

  for (const paragraph of paragraphs) {
    if (paragraph.length > maxCharacters) {
      if (current) result.push(current);
      current = '';
      for (let index = 0; index < paragraph.length; index += maxCharacters) {
        result.push(paragraph.slice(index, index + maxCharacters));
      }
      continue;
    }
    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length > maxCharacters && current) {
      result.push(current);
      current = paragraph;
    } else {
      current = candidate;
    }
  }
  if (current) result.push(current);
  return result;
}

export function classifyPaper1Page(page: number): { kind: KnowledgeKind; chapter: string } {
  if (page >= 88 && page <= 113) return { kind: 'sample', chapter: '不同等级作业评判·范文' };
  if (page >= 114 && page <= 125) return { kind: 'textbook', chapter: '作业评判练习' };
  if (page >= 126 && page <= 136) return { kind: 'textbook', chapter: '练习参考答案' };
  if (page >= 137) return { kind: 'textbook', chapter: '历年试卷一题目及文本类型' };
  if (page >= 65 && page <= 85) return { kind: 'textbook', chapter: '试卷一的写作架构' };
  if (page >= 26 && page <= 64) return { kind: 'textbook', chapter: '非文学文本的分析技巧' };
  if (page >= 10 && page <= 25) return { kind: 'textbook', chapter: '基础热身' };
  if (page >= 8 && page <= 9) return { kind: 'textbook', chapter: '试卷一评估标准概要' };
  return { kind: 'textbook', chapter: '前言与使用指南' };
}
