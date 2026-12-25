export class PayloadTooLargeError extends Error {
  constructor() {
    super('请求内容过大');
    this.name = 'PayloadTooLargeError';
  }
}

export function assertContentLength(request: Request, maxBytes: number): void {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > maxBytes) throw new PayloadTooLargeError();
}

export async function readTextBody(request: Request, maxBytes: number): Promise<string> {
  assertContentLength(request, maxBytes);
  if (!request.body) return '';

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new PayloadTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function parseJsonBody(request: Request, maxBytes = 1_000_000): Promise<unknown> {
  assertContentLength(request, maxBytes);
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new PayloadTooLargeError();
  return JSON.parse(text);
}

// multipart 上传不能只信声明的 content-length：缓冲后按实际字节数再校验一次。
export async function readMultipartForm(request: Request, maxBytes: number): Promise<FormData> {
  assertContentLength(request, maxBytes);
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new PayloadTooLargeError();
  const contentType = request.headers.get('content-type') ?? '';
  return new Response(buffer, { headers: { 'content-type': contentType } }).formData();
}

