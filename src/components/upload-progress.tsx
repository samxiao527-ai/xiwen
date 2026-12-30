'use client';

/** 极简上传进度条：确定进度时平滑前进，无进度（压缩/识别阶段）时显示克制的循环加载。 */
export function UploadProgressBar({ value, label }: { value?: number; label: string }) {
  const determinate = typeof value === 'number' && Number.isFinite(value);
  const normalized = determinate ? Math.max(0, Math.min(100, value)) : undefined;
  return (
    <div
      className={`upload-progress${determinate ? '' : ' is-indeterminate'}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={normalized === undefined ? undefined : Math.round(normalized)}
      aria-valuetext={normalized === undefined ? '上传中' : `上传中 ${Math.round(normalized)}%`}
    >
      <span
        className="upload-progress__fill"
        style={normalized === undefined ? undefined : { inlineSize: `${normalized}%` }}
      />
    </div>
  );
}
