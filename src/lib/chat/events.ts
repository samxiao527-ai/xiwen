export const CHAT_NDJSON_MEDIA_TYPE = 'application/x-ndjson';

export type ChatStage = 'understanding' | 'retrieving' | 'generating';
export type ChatStageState = 'started' | 'completed';

export type ChatStreamEvent =
  | { type: 'status'; stage: ChatStage; state: ChatStageState }
  | { type: 'final'; payload: Record<string, unknown> }
  | { type: 'error'; error: string; code?: string; status: number; reloginRequired?: boolean };

export type ChatEventSink = (event: ChatStreamEvent) => void | Promise<void>;

export async function readChatEventStream(
  response: Response,
  onEvent: ChatEventSink,
): Promise<void> {
  if (!response.body) throw new Error('回复事件流不可用，请稍后重试。');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const consumeLine = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      await onEvent(JSON.parse(trimmed) as ChatStreamEvent);
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('回复事件格式异常，请稍后重试。');
      throw error;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) await consumeLine(line);
    if (done) break;
  }
  await consumeLine(buffer);
}
