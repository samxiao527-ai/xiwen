import type { NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/proxy';

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    '/chat/:path*',
    '/conversations/:path*',
    '/tasks/:path*',
    '/memories/:path*',
    '/reports/:path*',
    '/ask',
    '/api/chat/:path*',
    '/api/conversations/:path*',
    '/api/tasks/:path*',
    '/api/memories/:path*',
    '/api/ask',
    '/api/auth/:path*',
    '/api/reports/:path*',
    '/api/uploads/:path*',
  ],
};
