import { NextRequest, NextResponse } from 'next/server';
import { fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { dbRateLimit, peekRateLimit, deleteRateLimit } from '@/lib/dbLimit';
import { logAdminAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { ADMIN_COOKIE, verifyAdminPassword } from '@/lib/auth';
import { ADMIN_SESSION_SECONDS, createAdminSession } from '@/lib/adminSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 10 * 60_000;

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  const failKey = `adminfail:${ip}`;
  try {
    const state = await peekRateLimit(failKey);
    if (state && state.resetAt.getTime() > Date.now() && state.count >= MAX_FAILS) {
      const sec = Math.max(1, Math.ceil((state.resetAt.getTime() - Date.now()) / 1000));
      return fail(429, `尝试过于频繁，请 ${sec} 秒后再试`);
    }

    const data = await readJson(req);
    const password = data && typeof data.password === 'string' ? data.password : '';
    if (!verifyAdminPassword(password)) {
      const r = await dbRateLimit(failKey, MAX_FAILS, FAIL_WINDOW_MS);
      if (r.count === MAX_FAILS) {
        void notify(`[luntan] 管理后台连续 ${MAX_FAILS} 次口令错误，已锁定 10 分钟（IP ${ip}）`);
      }
      return fail(401, '口令不正确');
    }
    await deleteRateLimit(failKey);
    await logAdminAudit('login', 'admin', null, ip);

    const token = await createAdminSession(ip);
    const secure = (req.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';
    const res = NextResponse.json({ ok: true });
    res.cookies.set(ADMIN_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: ADMIN_SESSION_SECONDS,
    });
    return res;
  } catch (e) {
    console.error('[api/admin/login]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
