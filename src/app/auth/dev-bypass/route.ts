import { NextResponse, type NextRequest } from 'next/server';
import { AUTH_BYPASS_ERROR_PARAM, attemptAuthBypass } from '@/lib/auth-bypass';

// 开发免登录旁路入口（仅 AUTH_BYPASS=1 + 本机 Host 时生效，见 src/lib/auth-bypass.ts）。
// 成功：写入 Supabase 会话 cookie 后回跳聊天页（或 next 指定的站内路径）；
// 失败或不适用：回到独立登录页，绝不静默绕过。
// 重定向 origin 固定为 request.nextUrl.origin：旁路绝不允许跳到 NEXT_PUBLIC_SITE_URL
// 配置的其他站点地址（该变量常用于生产站点 URL，本地开发可能指向另一 origin）。
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const next = request.nextUrl.searchParams.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/chat';

  const user = await attemptAuthBypass(request.headers.get('host'));
  if (!user) {
    return NextResponse.redirect(new URL(`/login?auth=${AUTH_BYPASS_ERROR_PARAM}`, origin));
  }
  return NextResponse.redirect(new URL(safeNext, origin));
}
