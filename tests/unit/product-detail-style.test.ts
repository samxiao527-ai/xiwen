import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceCss = readFileSync(path.join(process.cwd(), 'src/app/report-workspace.css'), 'utf8');
const workspaceSource = readFileSync(path.join(process.cwd(), 'src/components/report-workspace/report-workspace.tsx'), 'utf8');
const shellCss = readFileSync(path.join(process.cwd(), 'src/app/product-shell.css'), 'utf8');
const portfolioCss = readFileSync(path.join(process.cwd(), 'src/app/portfolio.css'), 'utf8');
const composer = readFileSync(path.join(process.cwd(), 'src/components/essay-composer.tsx'), 'utf8');
const composerCss = readFileSync(path.join(process.cwd(), 'src/app/essay-composer.css'), 'utf8');
const newReportPage = readFileSync(path.join(process.cwd(), 'src/app/reports/new/page.tsx'), 'utf8');

describe('产品界面细节与阅读优先级', () => {
  it('报告创建只保留一个品牌无衬线主标题，表单不再叠第二层标题与说明', () => {
    expect(newReportPage).toContain("'生成详细报告'");
    expect(newReportPage).toContain("'修改并生成新一版报告'");
    expect(newReportPage).not.toContain('eyebrow');
    expect(composer).not.toContain("'作文信息'");
    expect(composer).not.toContain('修改作文内容');
    expect(composerCss).toMatch(/\.report-new-header h1\s*\{[^}]*font-family:\s*var\(--rn-sans\)/);
    expect(composerCss).toMatch(/\.report-new-header h1\s*\{[^}]*font-weight:\s*600/);
    expect(composerCss).toMatch(/\.report-new-header h1\s*\{[^}]*font-size:\s*clamp\(/);
    expect(composerCss).toMatch(/\.essay-response__title\s*\{[^}]*font-family:\s*var\(--rn-sans\)/);
    for (const serif of ['Songti', 'STSong', 'Noto Serif', 'SimSun', '--rn-serif']) {
      expect(composerCss, serif).not.toContain(serif);
    }
    expect(shellCss).toMatch(/\.report-new-main\s*\{[^}]*flex:\s*1/);
  });

  it('报告创建页配色与工作台一致：白底浅灰侧栏、蓝色主按钮，其余中性色，不使用米色或朱红', () => {
    expect(composerCss).toContain('--rn-canvas: #ffffff;');
    expect(composerCss).toContain('--rn-sidebar: #f9fafb;');
    expect(composerCss).toContain('--rn-button: #0f0f0f;');
    expect(composerCss).toContain('--rn-primary: #4f46e5;');
    expect(composerCss).toContain('--rn-primary-hover: #4338ca;');
    expect(composerCss).toContain('--rn-primary-active: #312e81;');
    expect(composerCss).toContain('--rn-focus: #4f46e5;');
    expect(composerCss).not.toContain('#6366f1');
    expect(composerCss).toContain('--rn-focus-halo: rgb(99 102 241 / 7%);');
    expect(composerCss).toMatch(/\.button-primary\s*\{[^}]*background:\s*var\(--rn-primary\)/);
    expect(composerCss).toMatch(/\.button-primary:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--rn-primary-hover\)/);
    expect(composerCss).toMatch(/\.button-primary:disabled\s*\{[^}]*background:\s*var\(--rn-button-disabled\)/);
    expect(composerCss).toMatch(/input:checked \+ span\s*\{[^}]*background:\s*var\(--rn-primary\)/);
    expect(composerCss).toMatch(/\.status-info\s*\{[^}]*background:\s*#f5f5f5/);
    expect(composerCss).not.toContain('--rn-accent');
    expect(composerCss).not.toMatch(/#f6f1e7|#fbf8f1|#b0392b|#8f2c21|#f1ebdd|#dcd2bf|#eef2ff/i);
  });

  it('报告主列保留真实的左右留白，而不是被弹性布局撑满', () => {
    expect(shellCss).toMatch(/\.report-detail-shell > main\s*\{[^}]*padding-inline:\s*24px/);
    expect(shellCss).toMatch(/\.report-detail-shell \.report-shell--workspace\s*\{[^}]*inline-size:\s*100%/);
  });

  it('档案条目操作使用次级按钮并移除多余分隔线', () => {
    expect(portfolioCss).toMatch(/\.portfolio-item__actions\s*\{[^}]*border-block-start:\s*0/);
    expect(portfolioCss).toMatch(/\.portfolio-item__actions \.button\s*\{[^}]*background:\s*transparent/);
  });

  it('报告只在多应答时渲染应答切换工具栏，不再保留空工具栏占位', () => {
    expect(workspaceSource).toContain('const hasResponseSwitch = isPaper1 && report.level === \'HL\' && report.responses.length > 1;');
    expect(workspaceSource).toContain('{hasResponseSwitch ? (');
    expect(workspaceSource).not.toContain('<span />');
    expect(workspaceCss).not.toContain(':has(> span:empty)');
  });

  it('小屏报告操作区保持紧凑单行，详报下一步纵向排布', () => {
    const mobile = workspaceCss.match(/@media \(max-width: 600px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(mobile).toMatch(/\.report-workspace \.report-workspace__actions\s*\{[^}]*flex-direction:\s*row/);
    expect(mobile).toMatch(/\.report-workspace__next-step \.button\s*\{[^}]*inline-size:\s*100%/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*text-wrap:\s*pretty/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*word-break:\s*keep-all/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*overflow-wrap:\s*anywhere/);
    const tablet = workspaceCss.match(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(tablet).toMatch(/\.report-workspace__next-step\s*\{[^}]*flex-direction:\s*column/);
  });
});
