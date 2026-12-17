import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_COOKIE } from '@/lib/auth';
import { fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminSession, destroyAdminSession, destroyAllAdminSessions } from '@/lib/adminSession';
import { logAdminAudit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  const token = req.cookies.get(ADMIN_COOKIE)?.value;
  const data = await readJson(req).catch(() => null);
  const all = !!data && data.all === true;
  try {
    const wasAdmin = await isAdminSession(token, req.headers.get('user-agent') ?? '');
    if (all) await destroyAllAdminSessions();
    else await destroyAdminSession(token);
    if (wasAdmin) await logAdminAudit(all ? 'logout_all' : 'logout', 'admin', null, clientIp(req));
  } catch (e) {
    console.error('[api/admin/logout]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
  const secure = (req.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: 0,
  });
  return res;
}
