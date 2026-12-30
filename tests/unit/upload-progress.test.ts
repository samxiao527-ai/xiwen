import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UploadProgressBar } from '@/components/upload-progress';

describe('上传进度条', () => {
  it('确定进度时输出可访问的 progressbar 数值与宽度', () => {
    const html = renderToStaticMarkup(createElement(UploadProgressBar, { value: 42, label: '上传 原文.png' }));
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="上传 原文.png"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="100"');
    expect(html).toContain('aria-valuenow="42"');
    expect(html).toContain('aria-valuetext="上传中 42%"');
    expect(html).toContain('inline-size:42%');
    expect(html).not.toContain('is-indeterminate');
  });

  it('没有具体百分比（压缩/识别阶段）时显示不确定进度语义与循环动画类', () => {
    const html = renderToStaticMarkup(createElement(UploadProgressBar, { value: undefined, label: '上传 原文.png' }));
    expect(html).toContain('class="upload-progress is-indeterminate"');
    expect(html).toContain('aria-valuetext="上传中"');
    expect(html).not.toContain('aria-valuenow');
    expect(html).not.toContain('inline-size');
  });

  it('所有上传入口的进度文案只显示「上传中」，不再出现识别/准备/百分比阶段字样', () => {
    const sources = [
      'src/components/material-upload-field.tsx',
      'src/components/inline-text-upload.tsx',
      'src/components/upload-field.tsx',
      'src/components/chat/attachment-chip.tsx',
    ].map((file) => readFileSync(path.join(process.cwd(), file), 'utf8'));
    for (const source of sources) {
      expect(source).not.toMatch(/正在识别|正在准备|正在上传|正在提取文字|正在读取/);
      expect(source).toMatch(/(?:readingLabel|uploadingLabel) = '上传中'/);
    }
  });

  it('进度条为细长圆角轨道与近黑填充，并有柔和加载动画及减动态降级', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toMatch(/\.upload-progress\s*\{[^}]*block-size:\s*4px[^}]*border-radius:\s*999px[^}]*background:\s*#e8e8ed/);
    expect(css).toMatch(/\.upload-progress__fill\s*\{[^}]*background:\s*#1d1d1f[^}]*transition:\s*inline-size/);
    expect(css).toContain('.upload-progress.is-indeterminate .upload-progress__fill');
    expect(css).toContain('@keyframes upload-progress-slide');
    const reduced = css.indexOf('.upload-progress.is-indeterminate .upload-progress__fill { inline-size: 100%; animation: none; opacity: .45; }');
    expect(reduced).toBeGreaterThan(-1);
    expect(css.slice(Math.max(0, reduced - 120), reduced)).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
