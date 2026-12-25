import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceCss = readFileSync(path.join(process.cwd(), 'src/app/report-workspace.css'), 'utf8');
const printCss = readFileSync(path.join(process.cwd(), 'src/app/reports/[id]/print.css'), 'utf8');
const essayPanel = readFileSync(path.join(process.cwd(), 'src/components/report-workspace/essay-panel.tsx'), 'utf8');

describe('报告工作台纸墨视觉与响应式契约', () => {
  it('使用近黑、纸白、发丝语义色且不依赖紫蓝装饰', () => {
    expect(workspaceCss).toContain('--report-ink: var(--color-text)');
    expect(workspaceCss).toContain('--report-paper: var(--color-surface)');
    expect(workspaceCss).toContain('--report-hairline: var(--color-border)');
    expect(workspaceCss).not.toMatch(/linear-gradient|radial-gradient|var\(--indigo/);
  });

  it('Paper 1 左侧双文本、右侧反馈跨两行；Paper 2 双栏；正文使用 16px 中文 serif', () => {
    expect(workspaceCss).toMatch(/\.report-workspace\[data-assessment="paper1"\] \.report-workspace__grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);
    expect(workspaceCss).toContain('.report-workspace[data-assessment="paper1"] .report-workspace__feedback-panel { grid-column: 2; grid-row: 1 / span 2; }');
    expect(workspaceCss).toMatch(/\.report-workspace\[data-assessment="paper2"\] \.report-workspace__grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);
    expect(workspaceCss).toMatch(/\.report-workspace__source-body,\s*\.report-workspace__essay-body\s*\{[^}]*font-family:\s*var\(--font-serif\)[^}]*font-size:\s*16px[^}]*line-height:\s*1\.8/);
    expect(workspaceCss).toMatch(/--font-serif:[^;}]*Noto Serif SC[^;}]*Songti SC[^;}]*STSong[^;}]*serif/);
  });

  it('移动三视图互斥、定位控件保持 44px，并提供可见焦点和减动态规则', () => {
    for (const selector of [
      '[data-mobile-view="source"] [data-mobile-panel="essay"]',
      '[data-mobile-view="source"] [data-mobile-panel="feedback"]',
      '[data-mobile-view="essay"] [data-mobile-panel="source"]',
      '[data-mobile-view="essay"] [data-mobile-panel="feedback"]',
      '[data-mobile-view="feedback"] [data-mobile-panel="source"]',
      '[data-mobile-view="feedback"] [data-mobile-panel="essay"]',
    ]) expect(workspaceCss).toContain(selector);
    expect(workspaceCss).toContain('min-block-size: 44px');
    expect(workspaceCss).toContain(':focus-visible');
    expect(workspaceCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('标记聚合样式契约：类样式落地、防横向溢出、移动端命中区与定位按钮均 ≥44px', () => {
    expect(workspaceCss).toContain('.report-workspace__marker-summary');
    expect(workspaceCss).toContain('.report-workspace__marker-summary-item');
    expect(workspaceCss).toContain('.report-workspace__marker-summary-detail');
    // 聚合区/条目限制内联尺寸并使用 overflow-wrap，不产生横向溢出。
    expect(workspaceCss).toMatch(/\.report-workspace__marker-summary\s*\{[^}]*min-inline-size:\s*0[^}]*overflow-wrap:\s*anywhere/);
    expect(workspaceCss).toMatch(/\.report-workspace__marker-summary-detail\s*\{[^}]*flex:\s*1[^}]*overflow-wrap:\s*anywhere/);
    // 定位按钮 44×44 达标。
    expect(workspaceCss).toMatch(/\.report-workspace__locate\s*\{[^}]*min-block-size:\s*44px/);
    // 移动端聚合条目行高 ≥44px，且批注胶囊沿用 ::before 扩命中区做法。
    const mobile = workspaceCss.match(/@media \(max-width: 820px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(mobile).toMatch(/\.report-workspace__marker-summary-item\s*\{[^}]*min-block-size:\s*44px/);
    expect(mobile).toMatch(/\.report-workspace__marker::before\s*\{[^}]*inset:\s*-13px\s+-8px/);
    // 聚合结构样式归属样式表：essay-panel 不再携带内联 style。
    expect(essayPanel).toContain('report-workspace__marker-summary');
    expect(essayPanel).not.toContain('style={{');
  });

  it('移动断点取消固定面板高度与内层滚动，并保留下一行动 sticky', () => {
    const mobile = workspaceCss.match(/@media \(max-width: 820px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(mobile).toMatch(/\.report-workspace__grid\s*\{[^}]*block-size:\s*auto[^}]*min-block-size:\s*0[^}]*overflow:\s*visible/);
    expect(mobile).toMatch(/\.report-workspace__source-panel, \.report-workspace__essay-panel, \.report-workspace__feedback-panel\s*\{[^}]*block-size:\s*auto[^}]*overflow:\s*visible/);
    expect(mobile).toMatch(/\.report-workspace__source-scroll, \.report-workspace__essay-scroll, \.report-workspace__feedback-scroll\s*\{[^}]*overflow-y:\s*visible/);
    expect(mobile).toMatch(/\.report-workspace__next\s*\{[^}]*position:\s*sticky[^}]*inset-block-end:\s*0/);
  });

  it('打印样式覆盖原文与双引证分页', () => {
    expect(printCss).toContain('.report-print__source');
    expect(printCss).toContain('.report-print__source-paragraph');
    expect(printCss).toContain('.report-print__evidence');
  });
});
