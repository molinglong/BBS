import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';
import { validateId } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXCERPT_MAX = 120;

function excerpt(s: string): string {
  return [...s.replace(/\s+/g, ' ').trim()].slice(0, EXCERPT_MAX).join('');
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录后再点赞');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const targetType = data.targetType === 'topic' || data.targetType === 'reply' ? data.targetType : null;
  const targetId = validateId(data.targetId);
  if (!targetType || !targetId) return fail(400, '参数错误');

  try {
    const rl = await dbRateLimit(`like:${user.id}`, 30, 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const pool = getPool();
    let ownerId: number | null = null;
    let likeTopicId: number;
    let likeReplyId: number | null = null;
    let ex: string;

    if (targetType === 'topic') {
      const r = await pool.query<{ id: string; title: string; user_id: string | null }>(
        'SELECT id, title, user_id FROM topics WHERE id = $1 AND NOT is_deleted AND NOT is_pending',
        [targetId]
      );
      if (r.rowCount === 0) return fail(404, '内容不存在或不可见');
      ownerId = r.rows[0].user_id === null ? null : Number(r.rows[0].user_id);
      likeTopicId = Number(r.rows[0].id);
      ex = excerpt(r.rows[0].title);
    } else {
      const r = await pool.query<{ id: string; body: string; user_id: string | null; topic_id: string }>(
        `SELECT r.id, r.body, r.user_id, r.topic_id
         FROM replies r JOIN topics t ON t.id = r.topic_id
         WHERE r.id = $1 AND NOT r.is_deleted AND NOT r.is_pending AND NOT t.is_deleted AND NOT t.is_pending`,
        [targetId]
      );
      if (r.rowCount === 0) return fail(404, '内容不存在或不可见');
      ownerId = r.rows[0].user_id === null ? null : Number(r.rows[0].user_id);
      likeTopicId = Number(r.rows[0].topic_id);
      likeReplyId = Number(r.rows[0].id);
      ex = excerpt(r.rows[0].body);
    }

    let liked = false;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO likes (user_id, target_type, target_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, target_type, target_id) DO NOTHING
         RETURNING user_id`,
        [user.id, targetType, targetId]
      );
      if (ins.rowCount === 1) {
        liked = true;
        if (ownerId !== null && ownerId !== user.id) {
          await client.query(
            `INSERT INTO notifications (user_id, type, topic_id, reply_id, actor_name, actor_user_id, excerpt)
             SELECT $1, 'like', $2, $3::bigint, $4, $5, $6
             WHERE NOT EXISTS (
               SELECT 1 FROM notifications
               WHERE user_id = $1 AND type = 'like' AND actor_user_id = $5 AND topic_id = $2
                 AND reply_id IS NOT DISTINCT FROM $3::bigint
             )`,
            [ownerId, likeTopicId, likeReplyId, user.username, user.id, ex]
          );
        }
      } else {
        await client.query('DELETE FROM likes WHERE user_id = $1 AND target_type = $2 AND target_id = $3', [
          user.id,
          targetType,
          targetId,
        ]);
        liked = false;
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

    const cnt = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM likes WHERE target_type = $1 AND target_id = $2',
      [targetType, targetId]
    );
    return ok({ liked, count: cnt.rows[0].n });
  } catch (e) {
    console.error('[api/likes POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
