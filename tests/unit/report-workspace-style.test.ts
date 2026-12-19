import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceCss = readFileSync(path.join(process.cwd(), 'src/app/report-workspace.css'), 'utf8');
const printCss = readFileSync(path.join(process.cwd(), 'src/app/reports/[id]/print.css'), 'utf8');

describe('报告工作台纸墨视觉与响应式契约', () => {
  it('使用近黑、纸白、发丝语义色且不依赖紫蓝装饰', () => {
    expect(workspaceCss).toContain('--report-ink: #0a0a0a');
    expect(workspaceCss).toContain('--report-paper: #fafafa');
    expect(workspaceCss).toContain('--report-hairline: #e5e5e5');
    expect(workspaceCss).not.toMatch(/linear-gradient|radial-gradient|var\(--indigo/);
  });

  it('Paper 1 桌面三联、Paper 2 双栏，两个正文均使用 17px 中文 serif', () => {
    expect(workspaceCss).toMatch(/\[data-assessment="paper1"\][^{]*\.report-workspace__grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(workspaceCss).toMatch(/\[data-assessment="paper2"\][^{]*\.report-workspace__grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(360px,\s*\.82fr\)/);
    expect(workspaceCss).toMatch(/\.report-workspace__source-body,\s*\.report-workspace__essay-body\s*\{[^}]*font-family:[^;}]*serif[^}]*font-size:\s*17px/);
  });

  it('移动三视图互斥、定位控件保持 44px，并提供可见焦点和减动态规则', () => {
    for (const selector of [
      '[data-mobile-view="source"] [data-mobile-panel="essay"]',
      '[data-mobile-view="source"] [data-mobile-panel="feedback"]',
      '[data-mobile-view="essay"] [data-mobile-panel="source"]',
      '[data-mobile-view="feedback"] [data-mobile-panel="source"]',
    ]) expect(workspaceCss).toContain(selector);
    expect(workspaceCss).toContain('min-block-size: 44px');
    expect(workspaceCss).toContain(':focus-visible');
    expect(workspaceCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('打印样式覆盖原文与双引证分页', () => {
    expect(printCss).toContain('.report-print__source');
    expect(printCss).toContain('.report-print__source-paragraph');
    expect(printCss).toContain('.report-print__evidence');
  });
});
