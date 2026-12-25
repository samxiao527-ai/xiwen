import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { getSupabasePublicEnvOrNull } from './env';
import { createSupabaseAdminClient } from './admin';
import { isAuthBypassHost } from '@/lib/auth-bypass-shared';
import { checkApiRateLimit, RateLimitUnavailableError, type ApiRateCategory } from '@/lib/api-rate-limit';

export async function updateSession(request: NextRequest) {
  // 公共环境变量未配置时直接放行：受保护页面由 getCurrentUser 按未登录降级，
  // API 路由由 requireUser 返回 401，不在中间件抛错。
  const env = getSupabasePublicEnvOrNull();
  if (!env) return NextResponse.next({ request });
  const { url, anonKey } = env;

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(values) {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data: { user } } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  if (!user && !path.startsWith('/api/') && isAuthBypassHost(request.headers.get('host'))) {
    const bypassUrl = request.nextUrl.clone();
    bypassUrl.pathname = '/auth/dev-bypass';
    bypassUrl.search = '';
    bypassUrl.searchParams.set('next', `${path}${request.nextUrl.search}`);
    return NextResponse.redirect(bypassUrl);
  }
  if (!user && !path.startsWith('/api/')) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    loginUrl.searchParams.set('auth', 'required');
    loginUrl.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }
  const category: ApiRateCategory = !user ? 'auth'
    : path.includes('/uploads') ? 'upload'
      : path.includes('/ask') || path.includes('/chat') ? 'qa'
        : path.includes('/reports') ? 'report' : 'general';
  let rate: { allowed: boolean; retryAfterSeconds: number };
  try {
    rate = await checkApiRateLimit(createSupabaseAdminClient(), {
      userId: user?.id,
      ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown',
      route: path,
      category,
      ...(category === 'auth' ? { windowSeconds: 15 * 60 } : {}),
    });
  } catch (error) {
    if (error instanceof RateLimitUnavailableError || (error instanceof Error && error.message === 'Supabase 服务端环境变量未配置')) {
      return Response.json({ error: '限流服务暂时不可用，请求未执行，请稍后重试。' }, { status: 503 });
    }
    throw error;
  }
  if (!rate.allowed) {
    return Response.json({ error: `请求过于频繁，请在 ${rate.retryAfterSeconds} 秒后重试。` }, {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
    });
  }
  // 登录、注册和找回密码接口必须允许未登录访问；其他 API 返回机器可读 401，
  // 不能把 fetch 请求重定向到 HTML 登录页。
  if (!user && !path.startsWith('/api/auth/')) {
    return Response.json({ error: '请先登录' }, { status: 401 });
  }
  return response;
}
