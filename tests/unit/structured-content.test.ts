import { describe, expect, it } from 'vitest';

const structuredContentModuleUrl = new URL('../../src/lib/chat/structured-content.ts', import.meta.url).href;

async function loadStructuredContent() {
  const loadedModule = await import(/* @vite-ignore */ structuredContentModuleUrl).catch(() => null);
  expect(loadedModule, 'structured content module must exist').not.toBeNull();
  return loadedModule!;
}

describe('聊天结构化内容归一化', () => {
  it('展开 decision.structured，同时保留顶层字段并优先采用顶层冲突值', async () => {
    const { normalizeStructuredContent } = await loadStructuredContent();
    const reportDraft = {
      course: 'language_literature', assessmentType: 'paper2', level: 'SL',
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
    };
    const context = { currentObject: null, pendingConfirmation: null, pendingScope: null };
    const nested = { kind: 'nested', reportHandoff: true, reportDraft };
    const decision = { kind: 'reply', context, essayId: 'essay-1', structured: nested };

    const normalized = normalizeStructuredContent(decision);

    expect(normalized).toMatchObject({
      kind: 'reply', context, essayId: 'essay-1', reportHandoff: true, reportDraft,
    });
    expect(normalized.structured).toEqual(nested);
  });

  it('已经扁平的历史结构化内容保持原值', async () => {
    const { normalizeStructuredContent } = await loadStructuredContent();
    const flat = { kind: 'reply', reportHandoff: true };
    expect(normalizeStructuredContent(flat)).toBe(flat);
  });
});
