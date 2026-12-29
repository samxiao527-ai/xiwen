import { describe, expect, it } from 'vitest';
import { describeBatchFailures, joinRecognizedTexts, runSequentialFileUpload } from '@/lib/batch-upload';

function file(name: string): File {
  return { name } as File;
}

describe('批改页多文件识别批处理', () => {
  it('按选择顺序串行识别，文字换行合并', async () => {
    const order: string[] = [];
    const files = [file('第一篇.txt'), file('第二篇.txt'), file('第三篇.txt')];
    const outcome = await runSequentialFileUpload(files, async (current) => {
      order.push(current.name);
      return `${current.name} 的识别结果`;
    });
    expect(order).toEqual(['第一篇.txt', '第二篇.txt', '第三篇.txt']);
    expect(outcome.failures).toEqual([]);
    expect(joinRecognizedTexts(outcome.results)).toBe('第一篇.txt 的识别结果\n第二篇.txt 的识别结果\n第三篇.txt 的识别结果');
  });

  it('单个文件失败后继续处理其余文件，并记录失败文件名', async () => {
    const files = [file('正常.txt'), file('损坏.pdf'), file('后续.docx')];
    const outcome = await runSequentialFileUpload(files, async (current) => {
      if (current.name === '损坏.pdf') throw new Error('文件格式不支持');
      return current.name;
    });
    expect(outcome.results).toEqual(['正常.txt', '后续.docx']);
    expect(outcome.failures).toEqual([{ fileName: '损坏.pdf', message: '文件格式不支持' }]);
    expect(describeBatchFailures(outcome.failures)).toBe('损坏.pdf（文件格式不支持）');
  });

  it('全部失败时返回空的成功结果', async () => {
    const outcome = await runSequentialFileUpload([file('甲.pdf'), file('乙.pdf')], async () => {
      throw new Error('未读取到文字');
    });
    expect(outcome.results).toEqual([]);
    expect(outcome.failures).toHaveLength(2);
  });

  it('取消后不再处理后续文件', async () => {
    const controller = new AbortController();
    const order: string[] = [];
    const files = [file('一.txt'), file('二.txt'), file('三.txt')];
    await expect(runSequentialFileUpload(files, async (current) => {
      order.push(current.name);
      controller.abort();
      return current.name;
    }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(order).toEqual(['一.txt']);
  });

  it('合并文字时去掉首尾空白与空段', () => {
    expect(joinRecognizedTexts(['  第一段  ', '', '   ', '第二段\n续行'])).toBe('第一段\n第二段\n续行');
  });
});
