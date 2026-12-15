import type { ObjectPointer } from '@/lib/chat/schema';

const TYPE_LABEL: Record<ObjectPointer['type'], string> = {
  essay: '作文',
  report: '报告',
  task: '分析任务',
};

export function ContextBadge({ object }: { object: ObjectPointer | null }) {
  if (!object) return null;
  return (
    <p className="context-badge">
      当前讨论：《{object.title}》<span aria-hidden="true"> · </span>{TYPE_LABEL[object.type]}
    </p>
  );
}
