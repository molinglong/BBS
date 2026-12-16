import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getPool } from '@/db';
import { fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { dbRateLimit, peekRateLimit, deleteRateLimit } from '@/lib/dbLimit';
import {
  USER_COOKIE,
  USER_SESSION_SECONDS,
  createUserSession,
  hashPassword,
  isSecureRequest,
  verifyPassword,
} from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 10 * 60_000;

let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  const ipKey = `loginfail:${ip}`;

  const data = await readJson(req);
  const usernameRaw = data && typeof data.username === 'string' ? data.username.trim() : '';
  const password = data && typeof data.password === 'string' ? data.password : '';
  if (!usernameRaw || !password) return fail(400, '请输入用户名和密码');
  if (usernameRaw.length > 20 || password.length > 128) return fail(401, '用户名或密码错误');

  const lower = usernameRaw.toLowerCase();
  const userKey = `loginfail:u:${lower}`;

  try {
    const ipState = await peekRateLimit(ipKey);
    if (ipState && ipState.resetAt.getTime() > Date.now() && ipState.count >= MAX_FAILS) {
      const sec = Math.max(1, Math.ceil((ipState.resetAt.getTime() - Date.now()) / 1000));
      return fail(429, `尝试过于频繁，请 ${sec} 秒后再试`);
    }
    const userState = await peekRateLimit(userKey);
    if (userState && userState.resetAt.getTime() > Date.now() && userState.count >= MAX_FAILS) {
      const sec = Math.max(1, Math.ceil((userState.resetAt.getTime() - Date.now()) / 1000));
      return fail(429, `尝试过于频繁，请 ${sec} 秒后再试`);
    }

    const r = await getPool().query<{ id: string; username: string; password_hash: string; is_banned: boolean }>(
      'SELECT id, username, password_hash, is_banned FROM users WHERE username_lower = $1',
      [lower]
    );

    const row = r.rows[0];
    if (!row) await verifyPassword(password, await dummyHash());
    const okPassword = row ? await verifyPassword(password, row.password_hash) : false;

    if (!row || !okPassword) {
      await dbRateLimit(ipKey, MAX_FAILS, FAIL_WINDOW_MS);
      await dbRateLimit(userKey, MAX_FAILS, FAIL_WINDOW_MS);
      return fail(401, '用户名或密码错误');
    }
    if (row.is_banned) return fail(403, '该账号已被禁用');

    await deleteRateLimit(ipKey);
    await deleteRateLimit(userKey);

    const token = await createUserSession(Number(row.id), { ip, ua: req.headers.get('user-agent') ?? '' });
    const res = NextResponse.json({ ok: true, username: row.username });
    res.cookies.set(USER_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req.headers),
      path: '/',
      maxAge: USER_SESSION_SECONDS,
    });
    return res;
  } catch (e) {
    console.error('[api/auth/login]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
