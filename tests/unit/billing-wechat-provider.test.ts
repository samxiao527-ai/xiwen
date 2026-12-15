import { createCipheriv, createSign, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentEventError, PaymentProviderUnavailableError, getPaymentProvider } from '@/lib/billing/provider';
import { WeChatPayProvider, wechatConfigFromEnv, type WeChatPayConfig } from '@/lib/billing/wechat-provider';

const merchant = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const platform = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const API_V3_KEY = '0123456789abcdef0123456789abcdef';

function config(): WeChatPayConfig {
  return {
    mchid: '1230000109',
    appid: 'wx8888888888888888',
    apiV3Key: API_V3_KEY,
    certSerialNo: 'ABC123DEF456',
    privateKey: merchant.privateKey,
    platformCert: platform.publicKey,
  };
}

function encryptResource(plain: unknown, associatedData = 'transaction') {
  const nonce = randomBytes(12).toString('hex');
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY, 'utf8'), Buffer.from(nonce, 'utf8'));
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  return {
    algorithm: 'AEAD_AES_256_GCM',
    ciphertext: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64'),
    nonce,
    associated_data: associatedData,
  };
}

function signedWebhookRequest(body: string, signKey: string = platform.privateKey): Request {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(16).toString('hex');
  const signature = createSign('RSA-SHA256').update(`${timestamp}\n${nonce}\n${body}\n`).sign(signKey, 'base64');
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Wechatpay-Timestamp': timestamp,
      'Wechatpay-Nonce': nonce,
      'Wechatpay-Signature': signature,
      'Wechatpay-Serial': 'PLATFORM_CERT_SERIAL',
    },
    body,
  });
}

describe('WeChatPayProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('创建 Native 支付：请求按商户私钥签名，返回 code_url', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/native');
      const headers = init?.headers as Record<string, string>;
      const auth = headers.Authorization;
      const match = auth.match(
        /^WECHATPAY2-SHA256-RSA2048 mchid="1230000109",nonce_str="([^"]+)",signature="([^"]+)",timestamp="(\d+)",serial_no="ABC123DEF456"$/,
      );
      expect(match).not.toBeNull();
      const [, nonce, signature, timestamp] = match!;
      const body = String(init?.body);
      const message = `POST\n/v3/pay/transactions/native\n${timestamp}\n${nonce}\n${body}\n`;
      expect(createVerify('RSA-SHA256').update(message).verify(merchant.publicKey, signature, 'base64')).toBe(true);
      expect(JSON.parse(body)).toMatchObject({
        appid: 'wx8888888888888888',
        mchid: '1230000109',
        description: '单篇详细报告',
        out_trade_no: 'order-1',
        notify_url: 'https://example.com/api/billing/webhook',
        amount: { total: 9900, currency: 'CNY' },
      });
      return new Response(JSON.stringify({ code_url: 'weixin://wxpay/bizpayurl?pr=fake' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await new WeChatPayProvider(config()).createPayment({
      orderId: 'order-1',
      amountCents: 9900,
      description: '单篇详细报告',
      notifyUrl: 'https://example.com/api/billing/webhook',
    });
    expect(result.paymentUrl).toBe('weixin://wxpay/bizpayurl?pr=fake');
    expect(result.providerOrderId).toBe('order-1');
  });

  it('创建退款：out_refund_no 用内部退款单号，返回微信退款单号', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.mch.weixin.qq.com/v3/refund/domestic/refunds');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        out_trade_no: 'order-1',
        out_refund_no: 'refund-1',
        reason: '未生成有效报告',
        amount: { refund: 9900, total: 9900, currency: 'CNY' },
      });
      return new Response(JSON.stringify({ refund_id: '5030000123', status: 'PROCESSING' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await new WeChatPayProvider(config()).createRefund({
      orderId: 'order-1',
      providerOrderId: '420000123',
      refundId: 'refund-1',
      amountCents: 9900,
      totalCents: 9900,
      reason: '未生成有效报告',
    });
    expect(result.providerRefundId).toBe('5030000123');
  });

  it('验签并解密支付成功回调', async () => {
    const body = JSON.stringify({
      id: 'evt-wx-1',
      event_type: 'TRANSACTION.SUCCESS',
      resource: encryptResource({
        out_trade_no: 'order-1',
        transaction_id: '420000123',
        trade_state: 'SUCCESS',
        amount: { total: 9900, payer_total: 9900, currency: 'CNY' },
      }),
    });
    const event = await new WeChatPayProvider(config()).verifyAndParseWebhook(signedWebhookRequest(body));
    expect(event).toMatchObject({
      provider: 'wechat',
      providerEventId: 'evt-wx-1',
      type: 'payment.succeeded',
      orderId: 'order-1',
      amountCents: 9900,
      providerOrderId: '420000123',
    });
  });

  it('退款成功回调解密为 refund.succeeded', async () => {
    const body = JSON.stringify({
      id: 'evt-wx-2',
      event_type: 'REFUND.SUCCESS',
      resource: encryptResource(
        {
          out_trade_no: 'order-1',
          out_refund_no: 'refund-1',
          refund_id: '5030000123',
          refund_status: 'SUCCESS',
          amount: { total: 69900, refund: 50100 },
        },
        'refund',
      ),
    });
    const event = await new WeChatPayProvider(config()).verifyAndParseWebhook(signedWebhookRequest(body));
    expect(event).toMatchObject({
      type: 'refund.succeeded',
      orderId: 'order-1',
      amountCents: 50100,
      refundId: 'refund-1',
      providerRefundId: '5030000123',
    });
  });

  it('伪造签名（非平台证书私钥）拒绝', async () => {
    const attacker = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const body = JSON.stringify({
      id: 'evt-wx-3',
      event_type: 'TRANSACTION.SUCCESS',
      resource: encryptResource({ out_trade_no: 'order-1', trade_state: 'SUCCESS', amount: { total: 9900 } }),
    });
    await expect(
      new WeChatPayProvider(config()).verifyAndParseWebhook(signedWebhookRequest(body, attacker.privateKey)),
    ).rejects.toThrow(PaymentEventError);
  });

  it('密文被篡改（GCM 校验失败）拒绝', async () => {
    const resource = encryptResource({ out_trade_no: 'order-1', trade_state: 'SUCCESS', amount: { total: 9900 } });
    const raw = Buffer.from(resource.ciphertext, 'base64');
    raw[0] = raw[0] ^ 1;
    resource.ciphertext = raw.toString('base64');
    const body = JSON.stringify({ id: 'evt-wx-4', event_type: 'TRANSACTION.SUCCESS', resource });
    await expect(new WeChatPayProvider(config()).verifyAndParseWebhook(signedWebhookRequest(body))).rejects.toThrow(
      PaymentEventError,
    );
  });

  it('不支持的事件类型拒绝', async () => {
    const body = JSON.stringify({ id: 'evt-wx-5', event_type: 'PAYSCORE.USER_PAID', resource: encryptResource({}) });
    await expect(new WeChatPayProvider(config()).verifyAndParseWebhook(signedWebhookRequest(body))).rejects.toThrow(
      PaymentEventError,
    );
  });

  it('商户配置缺失时明确不可用，不切换 Fake', () => {
    expect(() => wechatConfigFromEnv({})).toThrow(PaymentProviderUnavailableError);
    expect(() => wechatConfigFromEnv({ WECHAT_PAY_MCHID: '1230000109' })).toThrow(PaymentProviderUnavailableError);
    expect(() =>
      wechatConfigFromEnv({
        WECHAT_PAY_MCHID: '1230000109',
        WECHAT_PAY_APPID: 'wx8888888888888888',
        WECHAT_PAY_API_V3_KEY: API_V3_KEY,
        WECHAT_PAY_CERT_SERIAL_NO: 'ABC123DEF456',
        WECHAT_PAY_PRIVATE_KEY: merchant.privateKey,
        WECHAT_PAY_PLATFORM_CERT: platform.publicKey,
      }),
    ).not.toThrow();
  });
});

describe('getPaymentProvider 渠道选择', () => {
  const ENV_KEYS = ['BILLING_PROVIDER', 'NODE_ENV', 'WECHAT_PAY_MCHID'];
  const saved = new Map<string, string | undefined>();
  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    saved.clear();
  });
  function stash() {
    for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  }

  it('非生产默认 Fake', () => {
    stash();
    delete process.env.BILLING_PROVIDER;
    process.env.NODE_ENV = 'test';
    expect(getPaymentProvider().name).toBe('fake');
  });

  it('生产环境未配置微信商户时明确不可用，不静默使用 Fake', () => {
    stash();
    delete process.env.BILLING_PROVIDER;
    process.env.NODE_ENV = 'production';
    expect(() => getPaymentProvider()).toThrow(PaymentProviderUnavailableError);
    process.env.BILLING_PROVIDER = 'fake';
    expect(() => getPaymentProvider()).toThrow(PaymentProviderUnavailableError);
  });

  it('选择微信但商户参数缺失时明确不可用', () => {
    stash();
    process.env.BILLING_PROVIDER = 'wechat';
    process.env.NODE_ENV = 'production';
    delete process.env.WECHAT_PAY_MCHID;
    expect(() => getPaymentProvider()).toThrow(PaymentProviderUnavailableError);
  });
});
