import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminRequest } from '@/lib/adminSession';
import { logAdminAudit } from '@/lib/audit';
import { validateId, validatePassword } from '@/lib/validate';
import { hashPassword } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(401, '请先登录管理后台');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const userId = validateId(data.userId);
  if (!userId) return fail(400, '用户不存在');
  const action = typeof data.action === 'string' ? data.action : '';
  const ip = clientIp(req);
  const pool = getPool();

  try {
    if (action === 'ban' || action === 'unban') {
      const banned = action === 'ban';
      const r = await pool.query('UPDATE users SET is_banned = $2 WHERE id = $1', [userId, banned]);
      if (r.rowCount === 0) return fail(404, '用户不存在');
      if (banned) {
        await pool.query('UPDATE user_sessions SET revoked = true WHERE user_id = $1', [userId]);
      }
      await logAdminAudit(action === 'ban' ? 'user_ban' : 'user_unban', 'user', userId, ip);
      return ok();
    }

    if (action === 'reset') {
      const uq = await pool.query<{ username: string }>('SELECT username FROM users WHERE id = $1', [userId]);
      if (uq.rowCount === 0) return fail(404, '用户不存在');
      const password = validatePassword(data.password, { username: uq.rows[0].username });
      if (!password.ok) return fail(400, password.error);
      const passwordHash = await hashPassword(password.value);
      const r = await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
      if (r.rowCount === 0) return fail(404, '用户不存在');
      await pool.query('UPDATE user_sessions SET revoked = true WHERE user_id = $1', [userId]);
      await logAdminAudit('user_reset_password', 'user', userId, ip);
      return ok();
    }

    return fail(400, '未知操作');
  } catch (e) {
    console.error('[api/admin/users]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
