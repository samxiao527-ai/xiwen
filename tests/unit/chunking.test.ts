import { describe, expect, it } from 'vitest';
import { chunkOcrPages, classifyPaper1Page } from '@/lib/knowledge/chunking';

describe('OCR 分页切块', () => {
  it('不跨页拼接并保留稳定 id 与页码', () => {
    const chunks = chunkOcrPages([
      { page: 1, text: '甲'.repeat(1000), confidence: 0.99 },
      { page: 2, text: '乙'.repeat(20), confidence: 0.98 },
    ], { sourceId: 'source-a', kind: 'textbook', maxCharacters: 600 });

    expect(chunks).toHaveLength(3);
    expect(chunks.map((chunk) => chunk.id)).toEqual([
      'source-a-p001-c01', 'source-a-p001-c02', 'source-a-p002-c01',
    ]);
    expect(chunks[0].pageStart).toBe(1);
    expect(chunks[0].pageEnd).toBe(1);
    expect(chunks[2].text).toBe('乙'.repeat(20));
  });

  it('只把书籍 PDF 88–113 页标为范文', () => {
    expect(classifyPaper1Page(87).kind).toBe('textbook');
    expect(classifyPaper1Page(88).kind).toBe('sample');
    expect(classifyPaper1Page(113).kind).toBe('sample');
    expect(classifyPaper1Page(114).kind).toBe('textbook');
  });
});
