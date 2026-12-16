import { NextRequest, NextResponse } from 'next/server';
import { fail, sameOrigin } from '@/lib/http';
import { USER_COOKIE, destroyUserSession, isSecureRequest } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  try {
    await destroyUserSession(req.cookies.get(USER_COOKIE)?.value);
  } catch (e) {
    console.error('[api/auth/logout]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(USER_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req.headers),
    path: '/',
    maxAge: 0,
  });
  return res;
}
