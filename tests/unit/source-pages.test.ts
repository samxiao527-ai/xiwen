import { describe, expect, it } from 'vitest';
import { appendContentUpload, appendMaterials, appendSourceUpload, contentFilesOf, sourceFilesOf } from '@/lib/grading/source-pages';
import type { MaterialRef, MaterialUploadResult } from '@/lib/grading/materials';

function material(index: number): MaterialRef {
  return {
    id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
    name: `原文-${index}.png`,
    mimeType: 'image/png',
    size: 1024 + index,
  };
}

function upload(index: number, text: string, materials?: MaterialRef[]): MaterialUploadResult {
  return {
    material: material(index),
    text,
    guidingQuestion: null,
    guidingQuestionStatus: 'not_found',
    ...(materials ? { materials } : {}),
  };
}

describe('被分析原文逐张追加', () => {
  it('先传第 1 张、再传第 2 张：文字按顺序拼接、两个原件都保留、第一页仍是 sourceFile', () => {
    const first = appendSourceUpload({ sourceText: '' }, upload(1, '第一页原文'));
    expect(first.sourceText).toBe('第一页原文');
    expect(first.sourceFile).toEqual(material(1));
    expect(first.sourceFiles).toEqual([material(1)]);

    const second = appendSourceUpload(first, upload(2, '第二页原文'));
    expect(second.sourceText).toBe('第一页原文\n第二页原文');
    expect(second.sourceFile).toEqual(material(1));
    expect(second.sourceFiles).toEqual([material(1), material(2)]);
  });

  it('分两次追加与一次选择多张得到相同结果', () => {
    const incremental = appendSourceUpload(
      appendSourceUpload({ sourceText: '' }, upload(1, '第一页')),
      upload(2, '第二页'),
    );
    const once = appendSourceUpload({ sourceText: '' }, upload(1, '第一页\n第二页', [material(1), material(2)]));
    expect(incremental).toEqual(once);
  });

  it('一次追加多张时全部新原件按顺序保留；重复上传同一原件不会重复计数', () => {
    const existing = { sourceText: '已有第一页', sourceFile: material(1), sourceFiles: [material(1)] };
    const appended = appendSourceUpload(existing, upload(2, '第二页', [material(2), material(3)]));
    expect(appended.sourceFiles?.map((item) => item.name)).toEqual(['原文-1.png', '原文-2.png', '原文-3.png']);
    expect(appended.sourceText).toBe('已有第一页\n第二页');

    const duplicated = appendSourceUpload(appended, upload(3, '第三页', [material(3), material(4)]));
    expect(duplicated.sourceFiles?.map((item) => item.id)).toEqual([material(1).id, material(2).id, material(3).id, material(4).id]);
  });

  it('旧草稿只有 sourceFile 时归一成单元素列表，再次上传后追加为新列表', () => {
    const legacy = { sourceText: '旧原文', sourceFile: material(1) };
    expect(sourceFilesOf(legacy)).toEqual([material(1)]);
    const next = appendSourceUpload(legacy, upload(2, '新一页'));
    expect(next.sourceText).toBe('旧原文\n新一页');
    expect(next.sourceFiles).toEqual([material(1), material(2)]);
    expect(next.sourceFile).toEqual(material(1));
  });

  it('新上传没有识别出文字时不清空已有文字，但保留新原件', () => {
    const existing = { sourceText: '用户手写或已识别的原文', sourceFile: material(1), sourceFiles: [material(1)] };
    const next = appendSourceUpload(existing, upload(2, '   '));
    expect(next.sourceText).toBe('用户手写或已识别的原文');
    expect(next.sourceFiles).toEqual([material(1), material(2)]);
  });
});

describe('学生作文逐张识别并追加', () => {
  it('第 1 张填入正文，第 2、3 张依次追加到末尾，前文保持不变', () => {
    const first = appendContentUpload({ content: '' }, '第一页作文文字', [material(1)]);
    expect(first.content).toBe('第一页作文文字');
    expect(first.contentFile).toEqual(material(1));
    expect(first.contentFiles).toEqual([material(1)]);

    const second = appendContentUpload(first, '第二页作文文字', [material(2)]);
    const third = appendContentUpload(second, '第三页作文文字', [material(3)]);
    expect(third.content).toBe('第一页作文文字\n第二页作文文字\n第三页作文文字');
    expect(third.contentFile).toEqual(material(1));
    expect(third.contentFiles).toEqual([material(1), material(2), material(3)]);
  });

  it('一次选择多张与分多次上传得到的正文和原件列表一致', () => {
    const incremental = appendContentUpload(
      appendContentUpload({ content: '' }, '第一页', [material(1)]),
      '第二页',
      [material(2)],
    );
    const once = appendContentUpload({ content: '' }, '第一页\n第二页', [material(1), material(2)]);
    expect(incremental).toEqual(once);
  });

  it('已有手写正文时不覆盖，新增 OCR 文字追加到末尾；纯文字文件没有原件也能追加', () => {
    const existing = { content: '我先前写好的第一段。', contentFile: material(1), contentFiles: [material(1)] };
    const next = appendContentUpload(existing, '上传识别出的第二段。', []);
    expect(next.content).toBe('我先前写好的第一段。\n上传识别出的第二段。');
    expect(next.contentFiles).toEqual([material(1)]);
    expect(next.contentFile).toEqual(material(1));
  });

  it('旧草稿只有 contentFile 时归一成单元素列表，缺少原件字段时返回空列表', () => {
    expect(contentFilesOf({ contentFile: material(1) })).toEqual([material(1)]);
    expect(contentFilesOf({})).toEqual([]);
    expect(contentFilesOf(null)).toEqual([]);
    expect(appendMaterials([material(1)], [material(1), material(2)])).toEqual([material(1), material(2)]);
  });
});
