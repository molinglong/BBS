import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { hashToken } from '@/lib/auth';
import { USER_COOKIE, hashPassword, userFromRequest, verifyPassword } from '@/lib/userAuth';
import { validatePassword } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const oldPassword = typeof data.oldPassword === 'string' ? data.oldPassword : '';
  const newPassword = validatePassword(data.newPassword);
  if (!newPassword.ok) return fail(400, newPassword.error);
  if (!oldPassword) return fail(400, '请输入当前密码');

  try {
    const rl = await dbRateLimit(`pwchange:${user.id}`, 10, 10 * 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const pool = getPool();
    const r = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
    if (r.rowCount === 0) return fail(401, '请先登录');

    const valid = await verifyPassword(oldPassword, r.rows[0].password_hash);
    if (!valid) return fail(400, '当前密码不正确');
    if (oldPassword === newPassword.value) return fail(400, '新密码不能与当前密码相同');

    const newHash = await hashPassword(newPassword.value);
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, newHash]);

    // 保留当前会话，其余会话全部失效
    const token = req.cookies.get(USER_COOKIE)?.value ?? '';
    await pool.query('DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2', [
      user.id,
      hashToken(token),
    ]);
    return ok();
  } catch (e) {
    console.error('[api/auth/password]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
