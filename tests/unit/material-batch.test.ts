import { describe, expect, it } from 'vitest';
import { aggregateMaterialUploads } from '@/lib/grading/material-batch';
import type { MaterialRef, MaterialUploadResult } from '@/lib/grading/materials';

function material(index: number): MaterialRef {
  return {
    id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
    name: `原件-${index}.png`,
    mimeType: 'image/png',
    size: 1024 + index,
  };
}

function result(index: number, overrides: Partial<MaterialUploadResult>): MaterialUploadResult {
  return {
    material: material(index),
    text: '',
    guidingQuestion: null,
    guidingQuestionStatus: 'not_found',
    ...overrides,
  };
}

describe('材料栏多文件结果聚合', () => {
  it('原文多文件按顺序合并文字，保留第一份原件，引导题取第一份提取结果', () => {
    const aggregate = aggregateMaterialUploads('source', [
      result(1, { text: '原文第一页', guidingQuestion: '第一份提取的引导题', guidingQuestionStatus: 'extracted' }),
      result(2, { text: '原文第二页', guidingQuestion: '第二份提取的引导题', guidingQuestionStatus: 'extracted' }),
    ]);
    expect(aggregate.material).toEqual(material(1));
    expect(aggregate.materials).toEqual([material(1), material(2)]);
    expect(aggregate.text).toBe('原文第一页\n原文第二页');
    expect(aggregate.guidingQuestion).toBe('第一份提取的引导题');
    expect(aggregate.guidingQuestionStatus).toBe('extracted');
  });

  it('引导题/所答题目多文件时合并提取出的题目；都没提取到时保留未找到状态', () => {
    const combined = aggregateMaterialUploads('question', [
      result(1, { text: '题目一全文', guidingQuestion: '题目一', guidingQuestionStatus: 'extracted' }),
      result(2, { text: '题目二全文', guidingQuestion: '题目二', guidingQuestionStatus: 'extracted' }),
    ]);
    expect(combined.material).toEqual(material(1));
    expect(combined.materials).toEqual([material(1), material(2)]);
    expect(combined.text).toBe('题目一全文\n题目二全文');
    expect(combined.guidingQuestion).toBe('题目一\n题目二');
    expect(combined.guidingQuestionStatus).toBe('extracted');

    const notFound = aggregateMaterialUploads('guiding', [
      result(1, { text: '未见题目一', guidingQuestionStatus: 'not_found' }),
      result(2, { text: '未见题目二', guidingQuestionStatus: 'not_found' }),
    ]);
    expect(notFound.guidingQuestion).toBeNull();
    expect(notFound.guidingQuestionStatus).toBe('not_found');
  });

  it('图片原文只直接交给视觉模型时保持不可用状态；混合时任一不可用且无提取结果标为不可用', () => {
    const imagesOnly = aggregateMaterialUploads('source', [
      result(1, { guidingQuestionStatus: 'unavailable' }),
      result(2, { guidingQuestionStatus: 'unavailable' }),
    ]);
    expect(imagesOnly.material).toEqual(material(1));
    expect(imagesOnly.text).toBe('');
    expect(imagesOnly.guidingQuestion).toBeNull();
    expect(imagesOnly.guidingQuestionStatus).toBe('unavailable');
  });
});
