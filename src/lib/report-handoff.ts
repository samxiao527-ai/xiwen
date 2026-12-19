import { gradingInputSchema, type GradingInput } from '@/lib/grading/schema';

const storageKey = 'xiwen:report-handoff';
type HandoffStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function writeReportHandoff(storage: HandoffStorage, currentUserId: string, input: GradingInput) {
  try {
    storage.setItem(storageKey, JSON.stringify({ ownerId: currentUserId, input }));
  } catch {
    // 存储不可用时仍可手动填写。
  }
}

export function readReportHandoff(storage: HandoffStorage, currentUserId: string): GradingInput | null {
  try {
    const stored = storage.getItem(storageKey);
    if (!stored) return null;
    // 交接只消费一次；legacy、跨账号和无效内容也必须清除，不能留给后续账号。
    storage.removeItem(storageKey);

    const raw: unknown = JSON.parse(stored);
    if (!raw || typeof raw !== 'object') return null;
    const envelope = raw as { ownerId?: unknown; input?: unknown };
    if (envelope.ownerId !== currentUserId) return null;
    const parsed = gradingInputSchema.safeParse(envelope.input);
    return parsed.success ? parsed.data : null;
  } catch {
    // 浏览器禁用存储或清理失败时安全降级，用户仍可手动填写。
    return null;
  }
}
