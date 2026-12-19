import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  attemptAuthBypass: vi.fn(async (): Promise<{ id: string; email: string } | null> => null),
  isAuthBypassHost: vi.fn(() => false),
  getCurrentUser: vi.fn(async () => null as unknown),
  headerHost: '127.0.0.1:3000' as string | null,
}));

vi.mock('@/lib/auth-bypass', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth-bypass')>();
  return { ...actual, attemptAuthBypass: mocks.attemptAuthBypass, isAuthBypassHost: mocks.isAuthBypassHost };
});
vi.mock('@/lib/auth', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('@/components/auth-panel', () => ({ AuthPanel: vi.fn(() => null) }));
vi.mock('@/components/chat/chat-workspace', () => ({ ChatWorkspace: vi.fn(() => null) }));
vi.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL | string) => {
      const location = typeof url === 'string' ? url : url.toString();
      return { status: 307, headers: { get: (name: string) => (name.toLowerCase() === 'location' ? location : null) } };
    },
  },
}));
vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT:${target}`), { digest: `NEXT_REDIRECT;${target}` });
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name.toLowerCase() === 'host' ? mocks.headerHost : null) }),
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));

import ChatPage from '@/app/chat/page';
import LoginPage from '@/app/login/page';
import { GET } from '@/app/auth/dev-bypass/route';
import { AuthPanel } from '@/components/auth-panel';
import { AUTH_BYPASS_ERROR_PARAM } from '@/lib/auth-bypass';

const BYPASS_USER = { id: 'bypass-user-id', email: 'dev-bypass@localhost' };

function makeRequest(path: string, host = '127.0.0.1:3000', nextOrigin?: string): NextRequest {
  return {
    headers: { get: (name: string) => (name.toLowerCase() === 'host' ? host : null) },
    nextUrl: new URL(`${nextOrigin ?? `http://${host}`}${path}`),
  } as unknown as NextRequest;
}

function locationOf(response: unknown): string {
  return (response as { headers: { get(name: string): string | null } }).headers.get('location') ?? '';
}

function findByType(node: unknown, type: unknown): ReactElement | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByType(child, type);
      if (found) return found;
    }
    return null;
  }
  const element = node as ReactElement<{ children?: unknown }>;
  if (element.type === type) return element;
  return findByType(element.props?.children, type);
}

let savedSiteUrl: string | undefined;

beforeEach(() => {
  savedSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  vi.clearAllMocks();
  mocks.getCurrentUser.mockResolvedValue(null);
  mocks.headerHost = '127.0.0.1:3000';
});

afterEach(() => {
  if (savedSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = savedSiteUrl;
});

describe('/auth/dev-bypass 路由', () => {
  it('成功重定向回到持有会话 cookie 的 Host，忽略 NEXT_PUBLIC_SITE_URL', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://production.example.com';
    mocks.attemptAuthBypass.mockResolvedValue(BYPASS_USER);
    const response = await GET(makeRequest('/auth/dev-bypass'));
    expect(locationOf(response)).toBe('http://127.0.0.1:3000/chat');
  });

  it('nextUrl 与实际 Host 不同步时仍回跳持有会话 cookie 的 Host', async () => {
    mocks.attemptAuthBypass.mockResolvedValue(BYPASS_USER);
    const response = await GET(makeRequest('/auth/dev-bypass?next=/reports/new', '127.0.0.1:3000', 'http://localhost:3000'));
    expect(locationOf(response)).toBe('http://127.0.0.1:3000/reports/new');
  });

  it('失败重定向同样不跳到配置的站点地址', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://production.example.com';
    mocks.attemptAuthBypass.mockResolvedValue(null);
    const response = await GET(makeRequest('/auth/dev-bypass'));
    expect(locationOf(response)).toBe(`http://127.0.0.1:3000/login?auth=${AUTH_BYPASS_ERROR_PARAM}`);
  });

  it('登录失败回跳到独立登录页', async () => {
    mocks.attemptAuthBypass.mockResolvedValue(null);
    const response = await GET(makeRequest('/auth/dev-bypass'));
    expect(locationOf(response)).toBe(`http://127.0.0.1:3000/login?auth=${AUTH_BYPASS_ERROR_PARAM}`);
    expect(mocks.attemptAuthBypass).toHaveBeenCalledWith('127.0.0.1:3000');
  });

  it('合法站内 next 原样保留', async () => {
    mocks.attemptAuthBypass.mockResolvedValue(BYPASS_USER);
    const response = await GET(makeRequest('/auth/dev-bypass?next=/reports/abc'));
    expect(locationOf(response)).toBe('http://127.0.0.1:3000/reports/abc');
  });

  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', '/\n.evil.com', '/\u0000.evil.com'])('非法 next=%s 清洗为 /chat', async (next) => {
    mocks.attemptAuthBypass.mockResolvedValue(BYPASS_USER);
    const response = await GET(makeRequest(`/auth/dev-bypass?next=${encodeURIComponent(next)}`));
    expect(locationOf(response)).toBe('http://127.0.0.1:3000/chat');
  });
});

describe('聊天与登录页旁路挂钩', () => {
  it('auth=bypass-error 不再触发旁路，登录页显示失败提示', async () => {
    mocks.isAuthBypassHost.mockReturnValue(true);
    const element = await LoginPage({ searchParams: Promise.resolve({ auth: AUTH_BYPASS_ERROR_PARAM }) });
    expect(mocks.isAuthBypassHost).not.toHaveBeenCalled();
    const panel = findByType(element, AuthPanel);
    expect(panel).not.toBeNull();
    expect((panel!.props as { authMessage?: string }).authMessage).toContain('本地免登录未生效');
  });

  it('未登录且旁路适用时重定向到 /auth/dev-bypass 并保留聊天地址', async () => {
    mocks.isAuthBypassHost.mockReturnValue(true);
    await expect(ChatPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      `NEXT_REDIRECT:/auth/dev-bypass?next=${encodeURIComponent('/chat')}`,
    );
    expect(mocks.isAuthBypassHost).toHaveBeenCalledWith('127.0.0.1:3000');
  });

  it('聊天查询参数进入旁路回跳地址', async () => {
    mocks.isAuthBypassHost.mockReturnValue(true);
    await expect(ChatPage({ searchParams: Promise.resolve({ c: 'conversation-1' }) })).rejects.toThrow(
      `NEXT_REDIRECT:/auth/dev-bypass?next=${encodeURIComponent('/chat?c=conversation-1')}`,
    );
  });

  it.each(['//evil.com', '/\\evil.com', '/\n.evil.com'])('已登录用户的非法 next=%s 不进入跳转目标', async (next) => {
    mocks.getCurrentUser.mockResolvedValue(BYPASS_USER);
    await expect(LoginPage({ searchParams: Promise.resolve({ next }) })).rejects.toThrow('NEXT_REDIRECT:/chat');
  });

  it('旁路不适用时登录页渲染登录面板且不跳转', async () => {
    mocks.isAuthBypassHost.mockReturnValue(false);
    const element = await LoginPage({ searchParams: Promise.resolve({}) });
    const panel = findByType(element, AuthPanel);
    expect(panel).not.toBeNull();
    expect((panel!.props as { authMessage?: string }).authMessage).toBeUndefined();
  });
});
