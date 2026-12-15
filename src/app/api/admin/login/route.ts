import { NextRequest, NextResponse } from 'next/server';
import { fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rateLimit';
import { ADMIN_COOKIE, createAdminCookieValue, verifyAdminPassword } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const rl = rateLimit(`adminlogin:${clientIp(req)}`, 10, 10 * 60_000);
  if (!rl.ok) return fail(429, `尝试过于频繁，请 ${rl.retryAfterSec} 秒后再试`);

  const data = await readJson(req);
  const password = data && typeof data.password === 'string' ? data.password : '';
  if (!verifyAdminPassword(password)) return fail(401, '口令不正确');

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, createAdminCookieValue(), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 3600,
  });
  return res;
}
