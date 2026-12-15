import { describe, expect, it } from 'vitest';
import { CHAT_NDJSON_MEDIA_TYPE, createChatEventResponse } from '@/lib/chat/stream';

async function lines(response: Response) {
  return (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
}

describe('chat NDJSON', () => {
  it('把原 JSON 成功响应包装为 final，并保留真实状态事件', async () => {
    const response = createChatEventResponse(async (emit) => {
      await emit({ type: 'status', stage: 'understanding', state: 'started' });
      return Response.json({ conversationId: 'c1', message: '回答' });
    });
    expect(response.headers.get('content-type')).toContain(CHAT_NDJSON_MEDIA_TYPE);
    expect(await lines(response)).toEqual([
      { type: 'status', stage: 'understanding', state: 'started' },
      { type: 'final', payload: { conversationId: 'c1', message: '回答' } },
    ]);
  });

  it('把业务错误响应包装为 error，不泄露堆栈', async () => {
    const response = createChatEventResponse(async () => Response.json(
      { error: '请先登录', code: 'unauthorized' },
      { status: 401 },
    ));
    expect(await lines(response)).toEqual([
      { type: 'error', error: '请先登录', code: 'unauthorized', status: 401, reloginRequired: true },
    ]);
  });
});
