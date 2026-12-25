import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceCss = readFileSync(path.join(process.cwd(), 'src/app/report-workspace.css'), 'utf8');
const shellCss = readFileSync(path.join(process.cwd(), 'src/app/product-shell.css'), 'utf8');
const portfolioCss = readFileSync(path.join(process.cwd(), 'src/app/portfolio.css'), 'utf8');
const composer = readFileSync(path.join(process.cwd(), 'src/components/essay-composer.tsx'), 'utf8');

describe('产品界面细节与阅读优先级', () => {
  it('报告创建保留一个主标题，并使用克制的表单标题', () => {
    expect(composer).toContain("'作文信息'");
    expect(composer).toContain("'修改作文内容'");
    expect(shellCss).toMatch(/\.report-new-header h1\s*\{[^}]*font-size:\s*30px/);
    expect(shellCss).toMatch(/\.report-new-main \.section-heading h2\s*\{[^}]*font-size:\s*20px/);
  });

  it('报告主列保留真实的左右留白，而不是被弹性布局撑满', () => {
    expect(shellCss).toMatch(/\.report-detail-shell > main\s*\{[^}]*padding-inline:\s*24px/);
    expect(shellCss).toMatch(/\.report-detail-shell \.report-shell--workspace\s*\{[^}]*inline-size:\s*100%/);
  });

  it('档案条目操作使用次级按钮并移除多余分隔线', () => {
    expect(portfolioCss).toMatch(/\.portfolio-item__actions\s*\{[^}]*border-block-start:\s*0/);
    expect(portfolioCss).toMatch(/\.portfolio-item__actions \.button\s*\{[^}]*background:\s*transparent/);
  });

  it('桌面报告隐藏空工具栏，避免正文前出现多余空白', () => {
    expect(workspaceCss).toMatch(/@media \(min-width: 1181px\)\s*\{[^}]*\.report-workspace__toolbar:has\(> span:empty\):not\(:has\(\.report-workspace__return\)\)\s*\{[^}]*display:\s*none/);
    expect(workspaceCss).toMatch(/@media \(min-width: 821px\)\s*\{[^}]*\.report-workspace\[data-assessment="paper2"\] \.report-workspace__toolbar:has\(> span:empty\):not\(:has\(\.report-workspace__return\)\)\s*\{[^}]*display:\s*none/);
  });

  it('小屏报告操作区保持紧凑单行，减少对反馈的遮挡', () => {
    const mobile = workspaceCss.match(/@media \(max-width: 600px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(mobile).toMatch(/\.report-workspace \.report-workspace__actions\s*\{[^}]*flex-direction:\s*row/);
    expect(mobile).toMatch(/\.report-workspace__next\s*\{[^}]*flex-direction:\s*row/);
    expect(mobile).toMatch(/\.report-workspace__next \.button\s*\{[^}]*inline-size:\s*auto/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*text-wrap:\s*pretty/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*word-break:\s*keep-all/);
    expect(mobile).toMatch(/\.report-workspace__header h1\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});
