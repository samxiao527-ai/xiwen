import { NextResponse, type NextRequest } from 'next/server';
import { AUTH_BYPASS_ERROR_PARAM, attemptAuthBypass } from '@/lib/auth-bypass';
import { safeNext } from '@/lib/auth/auth-contract';

// 开发免登录旁路入口（仅 AUTH_BYPASS=1 + 本机 Host 时生效，见 src/lib/auth-bypass.ts）。
// 成功：写入 Supabase 会话 cookie 后回跳聊天页（或 next 指定的站内路径）；
// 失败或不适用：回到独立登录页，绝不静默绕过。
// 成功时回到通过本机校验的 Host，避免会话 cookie 因主机名变化而丢失；
// 旁路绝不允许跳到 NEXT_PUBLIC_SITE_URL 配置的其他站点地址。
export async function GET(request: NextRequest) {
  const host = request.headers.get('host');
  const next = request.nextUrl.searchParams.get('next');

  const user = await attemptAuthBypass(host);
  if (!user) {
    return NextResponse.redirect(new URL(`/login?auth=${AUTH_BYPASS_ERROR_PARAM}`, request.nextUrl.origin));
  }
  // 旁路成功已证明 host 是本机地址。必须回到写入会话 cookie 的同一 host；
  // Next 的 nextUrl.origin 在部分开发配置下会被站点 URL 归一化为另一主机名。
  const origin = new URL(`http://${host}`);
  const target = new URL(safeNext(next), origin);
  return NextResponse.redirect(target.origin === origin.origin ? target : new URL('/chat', origin));
}
