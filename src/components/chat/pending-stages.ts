import type { ChatStage, ChatStageState } from '@/lib/chat/events';

export interface ChatPendingStage {
  stage: ChatStage;
  state: ChatStageState;
}

const STAGE_TEXT: Record<ChatStage, Record<ChatStageState, string>> = {
  understanding: { started: '正在理解问题', completed: '已理解问题' },
  retrieving: { started: '正在检索资料', completed: '已完成资料检索' },
  generating: { started: '正在生成回答', completed: '回答已生成' },
};

export function reduceChatStages(
  current: ChatPendingStage[],
  next: ChatPendingStage,
): ChatPendingStage[] {
  const index = current.findIndex((item) => item.stage === next.stage);
  if (index < 0) return [...current, next];
  return current.map((item, itemIndex) => itemIndex === index ? next : item);
}

export function chatStageText(stage: ChatPendingStage): string {
  return STAGE_TEXT[stage.stage][stage.state];
}
