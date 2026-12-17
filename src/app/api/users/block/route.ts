import { NextRequest } from 'next/server';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';
import { getPool } from '@/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  const viewer = await userFromRequest(req);
  if (!viewer) return fail(401, '请先登录');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');
  const name = typeof data.username === 'string' ? data.username.trim() : '';
  if (!name || name.length > 40 || typeof data.blocked !== 'boolean') return fail(400, '参数错误');
  const blocked = data.blocked;

  try {
    const rl = await dbRateLimit(`block:${viewer.id}`, 60, 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const pool = getPool();
    const r = await pool.query<{ id: string; username: string }>(
      'SELECT id, username FROM users WHERE username_lower = $1',
      [name.toLowerCase()]
    );
    if (r.rowCount === 0) return fail(404, '用户不存在');
    const targetId = Number(r.rows[0].id);
    if (targetId === viewer.id) return fail(400, '不能拉黑自己');

    if (blocked) {
      await pool.query(
        'INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [viewer.id, targetId]
      );
    } else {
      await pool.query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [
        viewer.id,
        targetId,
      ]);
    }
    return ok({ username: r.rows[0].username, blocked });
  } catch (e) {
    console.error('[api/users/block POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
