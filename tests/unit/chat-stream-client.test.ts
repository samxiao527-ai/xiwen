import { describe, expect, it, vi } from 'vitest';
import { readChatEventStream, type ChatStreamEvent } from '@/lib/chat/events';

function chunkedResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }));
}

describe('readChatEventStream', () => {
  it('跨分块逐行解析，并处理最后一行无换行的事件', async () => {
    const onEvent = vi.fn<(event: ChatStreamEvent) => void>();
    const response = chunkedResponse([
      '{"type":"status","stage":"understanding",',
      '"state":"started"}\n{"type":"final","payload":{"message":"回答"',
      '}}',
    ]);

    await readChatEventStream(response, onEvent);

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual([
      { type: 'status', stage: 'understanding', state: 'started' },
      { type: 'final', payload: { message: '回答' } },
    ]);
  });

  it('遇到非法 JSON 时明确报错', async () => {
    const response = new Response('{not-json}\n');
    await expect(readChatEventStream(response, vi.fn())).rejects.toThrow('回复事件格式异常');
  });
});
