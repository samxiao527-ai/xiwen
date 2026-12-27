import { ExternalLink, FileText, Image as ImageIcon } from 'lucide-react';
import { formatMaterialSize, type MaterialRef } from '@/lib/grading/materials';

export function materialHref(material: MaterialRef): string {
  return `/api/materials/${material.id}`;
}

/** 题目区的轻量原件链接：引导题 / 所答题目原件可随时打开核对。 */
export function MaterialLink({ material, label }: { material: MaterialRef; label: string }) {
  const isImage = material.mimeType.startsWith('image/');
  return (
    <a
      className="material-link"
      href={materialHref(material)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label}：${material.name}（在新窗口打开）`}
    >
      {isImage ? <ImageIcon size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
      <span className="material-link__label">{label}</span>
      <span className="material-link__name">{material.name}</span>
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}

/**
 * 被分析原文的原件回看：图片（如广告、海报）直接内嵌预览，PDF/Word 提供打开或下载入口。
 * 原件只通过本人鉴权路由读取，不在页面暴露存储路径。
 */
export function MaterialOriginal({ material, heading }: { material: MaterialRef; heading: string }) {
  const href = materialHref(material);
  const isImage = material.mimeType.startsWith('image/');
  if (!isImage) {
    const kind = material.mimeType === 'application/pdf' ? 'PDF' : '文档';
    return (
      <div className="material-original material-original--file">
        <span className="material-original__label">{heading}</span>
        <a className="material-original__file-link" href={href} target="_blank" rel="noopener noreferrer">
          <FileText size={16} aria-hidden="true" />
          <span className="material-original__file-name">{material.name}</span>
          <span className="material-original__meta">{kind} · {formatMaterialSize(material.size)}</span>
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
    );
  }
  return (
    <figure className="material-original material-original--image">
      <figcaption className="material-original__head">
        <span className="material-original__label">{heading}</span>
        <a className="material-original__open" href={href} target="_blank" rel="noopener noreferrer">
          {material.name} · 在新窗口查看 <ExternalLink size={12} aria-hidden="true" />
        </a>
      </figcaption>
      <a
        className="material-original__frame"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`在新窗口查看${heading}：${material.name}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 原件来自本人鉴权的 API 路由，不经过 Next 图片优化。 */}
        <img src={href} alt={`${heading}：${material.name}`} loading="lazy" />
      </a>
      <p className="material-original__note">视觉材料原件 · {formatMaterialSize(material.size)}。上方文字由 OCR 提取，评分引证以文字为准。</p>
    </figure>
  );
}
