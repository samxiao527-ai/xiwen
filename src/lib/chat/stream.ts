import { CHAT_NDJSON_MEDIA_TYPE, type ChatEventSink, type ChatStreamEvent } from './events';

export { CHAT_NDJSON_MEDIA_TYPE } from './events';

const FALLBACK_ERROR = '暂时无法回复，请稍后重试。你的输入已保留。';

export function createChatEventResponse(
  run: (emit: ChatEventSink) => Promise<Response>,
): Response {
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit: ChatEventSink = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      void (async () => {
        try {
          const response = await run(emit);
          const body = await response.json().catch(() => ({})) as Record<string, unknown>;
          if (response.ok) {
            await emit({ type: 'final', payload: body });
          } else {
            const event: ChatStreamEvent = {
              type: 'error',
              error: typeof body.error === 'string' ? body.error : FALLBACK_ERROR,
              status: response.status,
              ...(typeof body.code === 'string' ? { code: body.code } : {}),
              ...(response.status === 401 ? { reloginRequired: true } : {}),
            };
            await emit(event);
          }
        } catch {
          await emit({ type: 'error', error: FALLBACK_ERROR, status: 502 });
        } finally {
          if (!closed) {
            closed = true;
            controller.close();
          }
        }
      })();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': `${CHAT_NDJSON_MEDIA_TYPE}; charset=utf-8`,
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no',
    },
  });
}
