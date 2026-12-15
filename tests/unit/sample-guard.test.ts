import { describe, expect, it } from 'vitest';
import { findSampleOverlap, guardGeneratedText, normalizeForComparison } from '@/lib/knowledge/sample-guard';
import type { KnowledgeChunk } from '@/lib/knowledge/types';

function sample(id: string, text: string): KnowledgeChunk {
  return { id, sourceId: `source-${id}`, text, pageStart: 88, pageEnd: 88, chapter: '范文', tags: [], kind: 'sample', active: true };
}

describe('范文防泄漏', () => {
  const original = '这是一段用于验证范文防泄漏机制的连续中文文本长度已经超过二十五个字';
  const samples = [sample('a', original)];

  it('连续 25 字允许，26 字拦截并定位来源', () => {
    expect(findSampleOverlap(original.slice(0, 25), samples)).toBeNull();
    const result = findSampleOverlap(original.slice(0, 26), samples);
    expect(result).toMatchObject({ sourceId: 'source-a' });
    expect(result!.length).toBeGreaterThanOrEqual(26);
  });

  it('插入空白、换行和标点仍按相同正文拦截', () => {
    const disguised = [...original.slice(0, 26)].join('， \n');
    expect(findSampleOverlap(disguised, samples)).not.toBeNull();
    expect(normalizeForComparison('Ａ， b\n')).toBe('ab');
  });

  it('多个范文来源能返回实际匹配来源', () => {
    const other = sample('b', '完全不相同的范文内容只是为了测试来源定位是否准确而且不会和其他文本重合');
    expect(findSampleOverlap(other.text.slice(0, 30), [samples[0], other])?.sourceId).toBe('source-b');
  });

  it('安全文本通过，泄漏文本让整份输出失败', () => {
    expect(guardGeneratedText('这是自己的分析。', samples)).toBe('这是自己的分析。');
    expect(() => guardGeneratedText(original, samples)).toThrow('范文原文');
  });
});
