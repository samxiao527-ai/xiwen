import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const files = [
  'src/components/report-workspace/report-workspace.tsx',
  'src/components/report-workspace/report-print-content.tsx',
  'src/components/longitudinal-report-view.tsx',
  'src/components/marketing/marketing-home.tsx',
];

describe('课程版本与非官方评估文案', () => {
  it('其余四处界面统一说明 2021 版评分细则与 AI 非官方评估', () => {
    for (const file of files) {
      const source = readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(source, file).toContain('2021 版评分细则 · AI 非官方评估');
      expect(source, file).not.toMatch(/2021 锁定考纲|2021 考纲|当前激活/);
    }
  });

  it('作文创建页不再出现评分范围说明小字，报告内仍保留同一口径', () => {
    const composer = readFileSync(path.join(process.cwd(), 'src/components/essay-composer.tsx'), 'utf8');
    const report = readFileSync(path.join(process.cwd(), 'src/components/report-workspace/report-workspace.tsx'), 'utf8');
    expect(composer).not.toContain('2021 版评分细则');
    expect(composer).not.toContain('适用 2021 版课程结构');
    expect(composer).not.toContain('最新考试要求请以学校与 IB 官方文件为准');
    expect(report).toContain('2021 版评分细则 · AI 非官方评估');
  });
});
