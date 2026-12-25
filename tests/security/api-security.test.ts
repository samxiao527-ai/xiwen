import { describe, expect, it } from 'vitest';
import { assertContentLength, parseJsonBody, PayloadTooLargeError, readMultipartForm, readTextBody } from '@/lib/api-security';

describe('API 请求体限制', () => {
  it('content-length 超限时在读取前返回 413 类型错误', async () => {
    const request = new Request('http://localhost/api', { method: 'POST', headers: { 'content-length': '2000000' }, body: '{}' });
    await expect(parseJsonBody(request)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('小 JSON 正常解析', async () => {
    const request = new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ question: '问题' }) });
    await expect(parseJsonBody(request)).resolves.toEqual({ question: '问题' });
  });

  it('无 content-length 时也限制实际正文大小', async () => {
    const request = new Request('http://localhost/api', { method: 'POST', body: '文'.repeat(1_000_001) });
    await expect(parseJsonBody(request)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('multipart 在 formData 缓冲前按声明大小拒绝', () => {
    const request = new Request('http://localhost/api/uploads', { method: 'POST', headers: { 'content-length': '7000000' } });
    expect(() => assertContentLength(request, 6_000_000)).toThrow(PayloadTooLargeError);
    expect(() => assertContentLength(request, 8_000_000)).not.toThrow();
  });
});

describe('multipart 实际读取后的体积限制', () => {
  const boundary = '----vitestboundary';
  const multipart = (content: string) => `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="essay.txt"\r\ncontent-type: text/plain\r\n\r\n${content}\r\n--${boundary}--\r\n`;
  const multipartRequest = (body: string, contentLength?: string) => new Request('http://localhost/api/uploads', {
    method: 'POST',
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      ...(contentLength === undefined ? {} : { 'content-length': contentLength }),
    },
    body,
  });

  it('声明很小但实际正文超限仍然拒绝，不只信 content-length', async () => {
    const big = multipart('x'.repeat(6_000_001));
    const request = multipartRequest(big, '100');
    await expect(readMultipartForm(request, 6_000_000)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('声明很大时在读取前拒绝', async () => {
    const request = multipartRequest(multipart('小文件'), String(7_000_000));
    await expect(readMultipartForm(request, 6_000_000)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it('正常 multipart 按实际大小解析出文件', async () => {
    const request = multipartRequest(multipart('作文正文。'));
    const form = await readMultipartForm(request, 6_000_000);
    const file = form.get('file');
    expect(file).toBeInstanceOf(File);
    expect(file instanceof File && file.size).toBeLessThan(6_000_000);
  });
});

describe('原始文本流式字节限制', () => {
  it('按 UTF-8 实际字节而非字符数接受边界内文本', async () => {
    const text = '合法回调'.repeat(1_000);
    const request = new Request('http://localhost/api/billing/webhook', { method: 'POST', body: text });
    await expect(readTextBody(request, Buffer.byteLength(text))).resolves.toBe(text);
  });

  it('实际字节超限立即取消 reader，不等待完整缓冲', async () => {
    let reads = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1;
        if (reads === 1) controller.enqueue(new Uint8Array(65));
        else controller.enqueue(new Uint8Array(1));
      },
      cancel() { cancelled = true; },
    });
    const request = new Request('http://localhost/api/billing/webhook', {
      method: 'POST', body, duplex: 'half',
    } as RequestInit);
    await expect(readTextBody(request, 64)).rejects.toBeInstanceOf(PayloadTooLargeError);
    expect(reads).toBe(1);
    expect(cancelled).toBe(true);
  });
});
