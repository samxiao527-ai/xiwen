import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8');

describe('条款更新提示条位置与关闭入口', () => {
  it('提示条渲染在主内容区顶部，而不是顶部导航与工作区之间', () => {
    const page = read('src/app/chat/page.tsx');
    const workspace = read('src/components/chat/chat-workspace.tsx');

    // 不再由 /chat 页面在 ChatWorkspace 之前整行渲染，避免挤掉侧边栏头部。
    expect(page).not.toContain('<ConsentGate');
    const mainStart = workspace.indexOf('className={`chat-main');
    const gate = workspace.indexOf('<ConsentGate />');
    const stage = workspace.indexOf('className={`chat-stage');
    expect(mainStart).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(mainStart);
    expect(gate).toBeLessThan(stage);
  });

  it('提示条可关闭，且关闭只在当前标签页会话内生效', () => {
    const gate = read('src/components/consent-gate.tsx');

    expect(gate).toContain('aria-label="关闭条款更新提示"');
    expect(gate).toContain('sessionStorage');
    expect(gate).toContain('CURRENT_TERMS_VERSION');
  });

  it('提示条样式是主列内的轻量条，不再带挤压侧边栏的外侧留白', () => {
    const css = read('src/app/globals.css');
    const block = css.match(/^\.consent-gate \{.*$/m)?.[0] ?? '';

    expect(block).toContain('flex: none');
    expect(block).not.toMatch(/margin:\s*8px 24px/);
    expect(block).not.toMatch(/border-radius:\s*10px/);
    expect(css).toMatch(/@media print \{[\s\S]*?\.consent-gate\s*\{[\s\S]*?display:\s*none/);
  });
});
