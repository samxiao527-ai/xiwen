import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GradingInput } from '@/lib/grading/schema';

const handoffModuleUrl = new URL('../../src/lib/report-handoff.ts', import.meta.url).href;
const storageKey = 'xiwen:report-handoff';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

function draft(marker: string): GradingInput {
  return {
    course: 'language_literature',
    level: 'SL',
    assessmentType: 'paper2',
    question: `${marker} 的比较论文问题`,
    works: [`${marker}作品甲`, `${marker}作品乙`],
    content: `${marker}正文`.repeat(20),
  };
}

async function loadHandoff() {
  const handoff = await import(/* @vite-ignore */ handoffModuleUrl).catch(() => null);
  expect(handoff, 'report handoff storage module must exist').not.toBeNull();
  return handoff!;
}

describe('报告交接存储的用户隔离', () => {
  it('同一账号可以读取自己的完整交接草稿，并按原流程消费一次', async () => {
    const { readReportHandoff, writeReportHandoff } = await loadHandoff();
    const storage = new MemoryStorage();
    const input = draft('A');

    writeReportHandoff(storage, 'user-a', input);

    expect(JSON.parse(storage.getItem(storageKey)!)).toMatchObject({ ownerId: 'user-a', input });
    expect(readReportHandoff(storage, 'user-a')).toEqual(input);
    expect(storage.getItem(storageKey)).toBeNull();
    expect(readReportHandoff(storage, 'user-a')).toBeNull();
  });

  it('A 写入后 B 不可读取，并清理不可用的交接草稿', async () => {
    const { readReportHandoff, writeReportHandoff } = await loadHandoff();
    const storage = new MemoryStorage();
    writeReportHandoff(storage, 'user-a', draft('A'));

    expect(readReportHandoff(storage, 'user-b')).toBeNull();
    expect(storage.getItem(storageKey)).toBeNull();
  });

  it('legacy 无 owner 数据不会迁移给当前用户，并会被清理', async () => {
    const { readReportHandoff } = await loadHandoff();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify(draft('legacy')));

    expect(readReportHandoff(storage, 'user-a')).toBeNull();
    expect(storage.getItem(storageKey)).toBeNull();
  });

  it('A 切换到 B 再切回 A，不会把 B 的交接草稿交给 A', async () => {
    const { readReportHandoff, writeReportHandoff } = await loadHandoff();
    const storage = new MemoryStorage();
    const inputB = draft('B');

    writeReportHandoff(storage, 'user-a', draft('A'));
    expect(readReportHandoff(storage, 'user-b')).toBeNull();
    writeReportHandoff(storage, 'user-b', inputB);
    expect(readReportHandoff(storage, 'user-a')).not.toEqual(inputB);
    expect(readReportHandoff(storage, 'user-a')).toBeNull();
    expect(storage.getItem(storageKey)).toBeNull();
  });

  it.each(['getItem', 'removeItem'] as const)('%s 抛出 SecurityError 时安全返回 null', async (method) => {
    const { readReportHandoff } = await loadHandoff();
    const storage = new MemoryStorage();
    storage.setItem(storageKey, JSON.stringify({ ownerId: 'user-a', input: draft('A') }));
    storage[method] = () => {
      throw new DOMException('storage denied', 'SecurityError');
    };

    expect(readReportHandoff(storage, 'user-a')).toBeNull();
  });
});

describe('报告交接认证用户来源', () => {
  it('两个服务端页面都把 auth 返回的 user.id 传给客户端边界', () => {
    const chatPage = readFileSync(new URL('../../src/app/chat/page.tsx', import.meta.url), 'utf8');
    const reportPage = readFileSync(new URL('../../src/app/reports/new/page.tsx', import.meta.url), 'utf8');

    expect(chatPage).toContain('currentUserId={user.id}');
    expect(reportPage).toContain('currentUserId={user.id}');
  });
});
