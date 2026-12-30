import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceCss = readFileSync(path.join(process.cwd(), 'src/app/report-workspace.css'), 'utf8');
const printCss = readFileSync(path.join(process.cwd(), 'src/app/reports/[id]/print.css'), 'utf8');
const sourcePanel = readFileSync(path.join(process.cwd(), 'src/components/report-workspace/source-panel.tsx'), 'utf8');
const annotationPanel = readFileSync(path.join(process.cwd(), 'src/components/report-workspace/annotation-panel.tsx'), 'utf8');

describe('详细报告纸墨视觉与批注交互契约', () => {
  it('使用克制的黑白灰体系与低饱和批注双色，不依赖渐变和品牌紫填充', () => {
    expect(workspaceCss).toContain('--report-ink: #1d1d1f');
    expect(workspaceCss).toContain('--report-paper: #ffffff');
    expect(workspaceCss).toContain('--report-surface: #f5f5f7');
    expect(workspaceCss).toContain('--report-hairline: #e5e5e7');
    expect(workspaceCss).toContain('--report-strength: #248a3d');
    expect(workspaceCss).toContain('--report-issue: #b25000');
    expect(workspaceCss).not.toMatch(/linear-gradient|radial-gradient|var\(--indigo/);
    expect(workspaceCss).not.toContain('var(--color-brand)');
  });

  it('单篇文章居中阅读；打开批注详情时桌面端右侧让出 360px 讲解栏', () => {
    expect(workspaceCss).toContain('.report-workspace__reader { display: grid; grid-template-columns: minmax(0, 1fr); gap: 28px; align-items: start; }');
    expect(workspaceCss).toContain('.report-workspace__reader--has-detail { grid-template-columns: minmax(0, 1fr) 360px; }');
    expect(workspaceCss).toMatch(/\.report-workspace__essay-card\s*\{[^}]*max-inline-size:\s*820px/);
    expect(workspaceCss).toMatch(/\.report-workspace__essay-body\s*\{[^}]*font-family:\s*var\(--font-serif\)[^}]*font-size:\s*17px[^}]*line-height:\s*2/);
    expect(workspaceCss).toMatch(/\.report-workspace__source-body\s*\{[^}]*font-family:\s*var\(--font-serif\)[^}]*font-size:\s*16px[^}]*line-height:\s*1\.9/);
    expect(workspaceCss).toMatch(/--font-serif:[^;}]*Songti SC[^;}]*STSong[^;}]*Noto Serif SC[^;}]*serif/);
    expect(workspaceCss).toMatch(/\.report-workspace__annotation-panel\s*\{[^}]*position:\s*sticky/);
  });

  it('行内批注区分亮点与待提升，选中态与 44px 关闭/翻页目标齐全', () => {
    expect(workspaceCss).toContain('.report-workspace__annotation-highlight--strength');
    expect(workspaceCss).toContain('.report-workspace__annotation-highlight--issue');
    expect(workspaceCss).toContain('.report-workspace__annotation-highlight--strength.is-selected');
    expect(workspaceCss).toContain('.report-workspace__annotation-highlight--issue.is-selected');
    expect(workspaceCss).toContain('.report-workspace__annotation-marker--strength');
    expect(workspaceCss).toContain('.report-workspace__annotation-marker--issue');
    expect(workspaceCss).toContain('.report-workspace__annotation-marker--strength.is-selected');
    expect(workspaceCss).toContain('.report-workspace__annotation-marker--issue.is-selected');
    expect(workspaceCss).toMatch(/\.report-workspace__annotation-marker\s*\{[^}]*background:\s*var\(--report-paper\)/);
    expect(workspaceCss).toContain('.report-workspace__annotation-marker--strength.is-selected, .report-workspace__annotation-marker--issue.is-selected { background: var(--report-ink); border-color: var(--report-ink); color: #fff; box-shadow: none; }');
    expect(workspaceCss).toMatch(/\.report-workspace__annotation-close\s*\{[^}]*inline-size:\s*44px[^}]*block-size:\s*44px/);
    expect(workspaceCss).toMatch(/\.report-workspace__annotation-nav button\s*\{[^}]*min-block-size:\s*44px/);
    expect(annotationPanel).toContain('aria-label="关闭批注"');
    expect(annotationPanel).toContain('好在哪');
    expect(annotationPanel).toContain('问题在哪');
    expect(annotationPanel).toContain('怎么改');
    expect(annotationPanel).toContain('如何保持');
  });

  it('被分析原文为独立折叠栏：默认收起，可点击展开与收起', () => {
    expect(sourcePanel).toContain('<details className="report-workspace__source-panel"');
    expect(sourcePanel).not.toMatch(/<details[^>]*\bopen\b/);
    expect(sourcePanel).toContain('report-workspace__source-toggle--closed');
    expect(sourcePanel).toContain('report-workspace__source-toggle--open');
    expect(workspaceCss).toMatch(/\.report-workspace__source-summary\s*\{[^}]*cursor:\s*pointer/);
    expect(workspaceCss).toContain('.report-workspace__source-panel[open] .report-workspace__source-toggle--open { display: inline; }');
    expect(workspaceCss).toContain('.report-workspace__source-panel[open] .report-workspace__source-toggle--closed { display: none; }');
    expect(workspaceCss).toMatch(/\.report-workspace__source-scroll\s*\{[^}]*max-block-size:/);
  });

  it('旧版三页签、分页、定位按钮、批注胶囊与引证样式已全部移除', () => {
    for (const legacy of [
      '.report-workspace__locate',
      '.report-workspace__marker ',
      '.report-workspace__exact-highlight',
      '.report-workspace__mobile-view',
      'data-mobile-view',
      'report-workspace__return',
      'report-workspace__evidence',
      'report-workspace__tabs',
      'report-workspace__feedback-panel',
      'report-workspace__pagination',
      'citation-links',
    ]) {
      expect(workspaceCss).not.toContain(legacy);
    }
  });

  it('窄屏批注详情改为底部抽屉，详报纵向堆叠，并保留焦点与减动态规则', () => {
    const narrow = workspaceCss.match(/@media \(max-width: 980px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(narrow).toContain('.report-workspace__reader, .report-workspace__reader--has-detail { grid-template-columns: minmax(0, 1fr); }');
    expect(narrow).toMatch(/\.report-workspace__annotation-backdrop\s*\{[^}]*display:\s*block[^}]*position:\s*fixed/);
    expect(narrow).toMatch(/\.report-workspace__annotation-panel\s*\{[^}]*position:\s*fixed[^}]*inset-block-end:\s*0/);
    expect(narrow).toMatch(/\.report-workspace__source-scroll\s*\{[^}]*overflow-y:\s*visible/);
    const tablet = workspaceCss.match(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(tablet).toMatch(/\.report-workspace__overall-card\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(tablet).toMatch(/\.report-workspace__criteria-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(tablet).toMatch(/\.report-workspace__next-step\s*\{[^}]*flex-direction:\s*column/);
    expect(workspaceCss).toContain('min-block-size: 44px');
    expect(workspaceCss).toContain(':focus-visible');
    expect(workspaceCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('打印样式覆盖总评、逐句批注与原文，不保留引证/出处样式', () => {
    expect(printCss).toContain('.report-print__source');
    expect(printCss).toContain('.report-print__source-paragraph');
    expect(printCss).toContain('.report-print__essay');
    expect(printCss).toContain('.report-print__overall-evaluation');
    expect(printCss).toContain('.report-print__annotation');
    expect(printCss).not.toContain('.report-print__evidence');
    expect(printCss).not.toContain('.citation-links');
  });
});
