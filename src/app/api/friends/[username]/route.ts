import { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';
import { getFriendState } from '@/lib/friends';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['request', 'accept', 'ignore', 'cancel', 'remove']);

async function notifyFriend(
  client: PoolClient,
  userId: number,
  type: 'friend_request' | 'friend_accept',
  actorId: number,
  actorName: string
) {
  await client.query(
    `INSERT INTO notifications (user_id, type, topic_id, reply_id, actor_name, actor_user_id, excerpt)
     SELECT $1, $2, NULL, NULL, $3, $4, ''
     WHERE NOT EXISTS (
       SELECT 1 FROM notifications
       WHERE user_id = $1 AND type = $2 AND actor_user_id = $4 AND NOT is_read
     )`,
    [userId, type, actorName, actorId]
  );
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ username: string }> }) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  const viewer = await userFromRequest(req);
  if (!viewer) return fail(401, '请先登录');

  const data = await readJson(req);
  const action = data && typeof data.action === 'string' ? data.action : '';
  if (!ACTIONS.has(action)) return fail(400, '参数错误');

  const { username: rawName } = await ctx.params;
  let name = rawName;
  try {
    name = decodeURIComponent(rawName);
  } catch {}
  name = name.trim();
  if (!name || name.length > 40) return fail(400, '参数错误');

  try {
    if (action === 'request') {
      const rlMin = await dbRateLimit(`friendreq:min:${viewer.id}`, 15, 60_000);
      if (!rlMin.ok) return fail(429, `操作太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
      const rlHour = await dbRateLimit(`friendreq:hour:${viewer.id}`, 60, 3_600_000);
      if (!rlHour.ok) return fail(429, `操作太频繁，请 ${rlHour.retryAfterSec} 秒后再试`);
    } else {
      const rl = await dbRateLimit(`friend:${viewer.id}`, 120, 60_000);
      if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);
    }

    const pool = getPool();
    const tRes = await pool.query<{ id: string; username: string; is_banned: boolean }>(
      'SELECT id, username, is_banned FROM users WHERE username_lower = $1',
      [name.toLowerCase()]
    );
    if (tRes.rowCount === 0 || tRes.rows[0].is_banned) return fail(404, '用户不存在');
    const target = tRes.rows[0];
    const targetId = Number(target.id);
    if (targetId === viewer.id) return fail(400, '不能添加自己为好友');

    const state = await getFriendState(viewer.id, targetId);

    if (action === 'request' && state.friend) return ok({ state });
    if (action === 'accept' && state.friend) {
      await pool.query(
        'DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)',
        [viewer.id, targetId]
      );
      return ok({ state });
    }
    if (action === 'accept' && !state.incomingPending && !state.followsYou) {
      return fail(400, '没有待处理的好友申请');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (action === 'request') {
        await client.query(
          'INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [viewer.id, targetId]
        );
        if (state.followsYou) {
          // 对方已关注我：回关直接成为好友
          await client.query(
            'DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)',
            [viewer.id, targetId]
          );
          await notifyFriend(client, targetId, 'friend_accept', viewer.id, viewer.username);
        } else {
          await client.query(
            'INSERT INTO friend_requests (from_id, to_id) VALUES ($1, $2) ON CONFLICT (from_id, to_id) DO NOTHING',
            [viewer.id, targetId]
          );
          await notifyFriend(client, targetId, 'friend_request', viewer.id, viewer.username);
        }
      } else if (action === 'accept') {
        await client.query(
          'INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [viewer.id, targetId]
        );
        await client.query(
          'DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)',
          [viewer.id, targetId]
        );
        await client.query(
          `UPDATE notifications SET is_read = true
           WHERE user_id = $1 AND type = 'friend_request' AND actor_user_id = $2`,
          [viewer.id, targetId]
        );
        await notifyFriend(client, targetId, 'friend_accept', viewer.id, viewer.username);
      } else if (action === 'ignore') {
        await client.query('DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2', [
          targetId,
          viewer.id,
        ]);
        await client.query(
          `UPDATE notifications SET is_read = true
           WHERE user_id = $1 AND type = 'friend_request' AND actor_user_id = $2`,
          [viewer.id, targetId]
        );
      } else if (action === 'cancel') {
        await client.query('DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2', [
          viewer.id,
          targetId,
        ]);
      } else if (action === 'remove') {
        await client.query(
          `DELETE FROM follows
           WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)`,
          [viewer.id, targetId]
        );
        await client.query(
          'DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)',
          [viewer.id, targetId]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      throw e;
    } finally {
      client.release();
    }

    return ok({ state: await getFriendState(viewer.id, targetId) });
  } catch (e) {
    console.error('[api/friends]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
