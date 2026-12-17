import { NextRequest, NextResponse } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { hasSensitiveText } from '@/lib/lexicon';
import { isIpBanned } from '@/lib/bans';
import { isReadOnly } from '@/lib/settings';
import { verifyCapRequest } from '@/lib/cap';
import { validateUsername, validatePassword, checkBotSignals } from '@/lib/validate';
import {
  USER_COOKIE,
  USER_SESSION_SECONDS,
  createUserSession,
  hashPassword,
  isSecureRequest,
} from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止注册');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭注册');
    const rlMin = await dbRateLimit(`reg:min:${ip}`, 3, 60_000);
    if (!rlMin.ok) return fail(429, `注册太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`reg:hr:${ip}`, 10, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `注册太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
  } catch (e) {
    console.error('[api/auth/register rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const bot = checkBotSignals(data);
  if (bot) return fail(400, bot);

  const username = validateUsername(data.username);
  if (!username.ok) return fail(400, username.error);
  const password = validatePassword(data.password, { username: username.value });
  if (!password.ok) return fail(400, password.error);

  try {
    if (!(await verifyCapRequest(req, data.capToken))) return fail(400, '人机验证失败，请刷新页面后重试');
  } catch (e) {
    console.error('[api/auth/register cap]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  try {
    if (await hasSensitiveText(username.value)) return fail(400, '该用户名不可用，请换一个');

    const pool = getPool();
    const passwordHash = await hashPassword(password.value);
    let userId: number;
    try {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (username, username_lower, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [username.value, username.value.toLowerCase(), passwordHash]
      );
      userId = Number(r.rows[0].id);
    } catch (e: unknown) {
      if ((e as { code?: string }).code === '23505') return fail(409, '该用户名已被注册');
      throw e;
    }

    const token = await createUserSession(userId, { ip, ua: req.headers.get('user-agent') ?? '' });
    const res = NextResponse.json({ ok: true, username: username.value });
    res.cookies.set(USER_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req.headers),
      path: '/',
      maxAge: USER_SESSION_SECONDS,
    });
    return res;
  } catch (e) {
    console.error('[api/auth/register]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
