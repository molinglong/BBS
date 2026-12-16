import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function loadTarget(rawUsername: string) {
  let username = rawUsername;
  try {
    username = decodeURIComponent(rawUsername);
  } catch {}
  const r = await getPool().query<{ id: string; username: string; is_banned: boolean }>(
    'SELECT id, username, is_banned FROM users WHERE username_lower = $1',
    [username.toLowerCase()]
  );
  return r.rows[0] ?? null;
}

async function getState(viewerId: number, targetId: number) {
  const pool = getPool();
  const [a, b, c] = await Promise.all([
    pool.query('SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2', [viewerId, targetId]),
    pool.query('SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2', [targetId, viewerId]),
    pool.query<{ n: number }>('SELECT count(*)::int AS n FROM follows WHERE followee_id = $1', [targetId]),
  ]);
  const following = (a.rowCount ?? 0) > 0;
  const followsYou = (b.rowCount ?? 0) > 0;
  return { following, followsYou, mutual: following && followsYou, followersCount: c.rows[0].n };
}

async function handle(req: NextRequest, ctx: { params: Promise<{ username: string }> }, follow: boolean) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const viewer = await userFromRequest(req);
  if (!viewer) return fail(401, '请先登录');

  const { username } = await ctx.params;

  try {
    const rl = await dbRateLimit(`follow:${viewer.id}`, 60, 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const target = await loadTarget(username);
    if (!target || target.is_banned) return fail(404, '用户不存在');
    const targetId = Number(target.id);
    if (targetId === viewer.id) return fail(400, '不能关注自己');

    const pool = getPool();
    if (follow) {
      const ins = await pool.query(
        `INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING
         RETURNING 1`,
        [viewer.id, targetId]
      );
      if ((ins.rowCount ?? 0) > 0) {
        await pool.query(
          `INSERT INTO notifications (user_id, type, topic_id, reply_id, actor_name, actor_user_id, excerpt)
           SELECT $1, 'follow', NULL, NULL, $2, $3, ''
           WHERE NOT EXISTS (
             SELECT 1 FROM notifications
             WHERE user_id = $1 AND type = 'follow' AND actor_user_id = $3 AND NOT is_read
           )`,
          [targetId, viewer.username, viewer.id]
        );
      }
    } else {
      await pool.query('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [viewer.id, targetId]);
    }

    return ok(await getState(viewer.id, targetId));
  } catch (e) {
    console.error('[api/users follow]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ username: string }> }) {
  return handle(req, ctx, true);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ username: string }> }) {
  return handle(req, ctx, false);
}
