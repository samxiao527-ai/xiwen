import { describe, expect, it } from 'vitest';
import {
  listChatObjectsFrom,
  objectLabel,
  resolveObjectReference,
  type ChatObject,
  type ObjectListingSource,
} from '@/lib/chat/objects';
import type { ObjectPointer } from '@/lib/chat/schema';

const essayA: ChatObject = {
  type: 'essay', id: 'e-a', title: '孤独比较一稿', createdAt: '2026-11-10T08:00:00.000Z',
  assessmentType: 'paper2', level: 'SL',
};
const essayB: ChatObject = {
  type: 'essay', id: 'e-b', title: '孤独比较二稿', createdAt: '2026-11-15T08:00:00.000Z',
  assessmentType: 'paper1', level: 'HL',
};
const reportA: ChatObject = {
  type: 'report', id: 'r-a', title: '孤独比较一稿 报告', createdAt: '2026-11-11T08:00:00.000Z', status: 'complete',
};
const taskA: ChatObject = {
  type: 'task', id: 't-a', title: '跨作文分析', createdAt: '2026-11-16T08:00:00.000Z', status: 'running',
};

describe('对象引用解析', () => {
  it('空引用回退到当前对象', () => {
    const current: ObjectPointer = { type: 'essay', id: 'e-a', title: '孤独比较一稿', at: '2026-11-17T00:00:00.000Z' };
    expect(resolveObjectReference([essayA, essayB], null, current))
      .toEqual({ status: 'resolved', object: essayA });
    expect(resolveObjectReference([essayA, essayB], '这篇', current))
      .toEqual({ status: 'resolved', object: essayA });
  });

  it('没有当前对象且没有引用时无法解析', () => {
    expect(resolveObjectReference([essayA], '', null).status).toBe('unresolved');
    expect(resolveObjectReference([essayA], '这篇', null).status).toBe('unresolved');
  });

  it('当前对象已失效（不在可见列表）时无法解析', () => {
    const stale: ObjectPointer = { type: 'essay', id: 'e-deleted', title: '已删除', at: '2026-11-17T00:00:00.000Z' };
    expect(resolveObjectReference([essayA], '', stale).status).toBe('unresolved');
  });

  it('“上一篇”指最近保存的作文，“上次报告”指最近的报告', () => {
    const objects = [essayA, essayB, reportA];
    expect(resolveObjectReference(objects, '上一篇作文', null))
      .toEqual({ status: 'resolved', object: essayB });
    expect(resolveObjectReference(objects, '上次报告', null))
      .toEqual({ status: 'resolved', object: reportA });
  });

  it('“上一次分析”指最近的分析任务', () => {
    expect(resolveObjectReference([essayA, taskA], '上一次分析', null))
      .toEqual({ status: 'resolved', object: taskA });
  });

  it('标题精确或部分匹配到单个对象时解析成功', () => {
    expect(resolveObjectReference([essayA, essayB], '《孤独比较二稿》', null))
      .toEqual({ status: 'resolved', object: essayB });
  });

  it('标题匹配到多个对象时返回候选而不猜测', () => {
    const resolution = resolveObjectReference([essayA, essayB], '孤独比较', null);
    expect(resolution.status).toBe('ambiguous');
    if (resolution.status === 'ambiguous') {
      expect(resolution.candidates.map((candidate) => candidate.id)).toEqual(['e-b', 'e-a']);
    }
  });

  it('完全不匹配时返回 unresolved', () => {
    expect(resolveObjectReference([essayA, essayB], '不存在的标题', null).status).toBe('unresolved');
  });
});

describe('对象列表与展示', () => {
  it('合并作文、报告与任务并按时间倒序排列', async () => {
    const source: ObjectListingSource = {
      listEssays: async () => [
        { id: 'e-a', title: '作文甲', level: 'SL', assessment_type: 'paper2', created_at: '2026-11-10T08:00:00.000Z' },
        { id: 'e-b', title: '作文乙', level: 'HL', assessment_type: 'paper1', created_at: '2026-11-16T08:00:00.000Z' },
      ],
      listReports: async () => [
        { id: 'r-a', title: '报告甲', status: 'complete', created_at: '2026-11-12T08:00:00.000Z' },
      ],
      listTasks: async () => [
        { id: 't-a', kind: 'cross_essay_analysis', status: 'running', created_at: '2026-11-15T08:00:00.000Z' },
      ],
    };
    const objects = await listChatObjectsFrom(source);
    expect(objects.map((object) => object.id)).toEqual(['e-b', 't-a', 'r-a', 'e-a']);
    expect(objects.find((object) => object.id === 'e-b')).toMatchObject({ type: 'essay', level: 'HL', assessmentType: 'paper1' });
    expect(objects.find((object) => object.id === 't-a')).toMatchObject({ type: 'task', status: 'running' });
  });

  it('对象标签包含标题、卷别、级别与日期', () => {
    expect(objectLabel(essayB)).toContain('《孤独比较二稿》');
    expect(objectLabel(essayB)).toContain('Paper 1');
    expect(objectLabel(essayB)).toContain('HL');
    expect(objectLabel(essayB)).toContain('2026-11-15');
  });
});
