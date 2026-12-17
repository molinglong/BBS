import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';
import { validateBody } from '@/lib/validate';
import { hasSensitiveText } from '@/lib/lexicon';
import { getSendPermission, isStrangerLimited } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MSG_MAX = 1000;

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const toRaw = typeof data.to === 'string' ? data.to.trim() : '';
  if (!toRaw || toRaw.length > 40) return fail(400, '请选择私信对象');

  const bodyRes = validateBody(data.body, MSG_MAX, '消息');
  if (!bodyRes.ok) return fail(400, bodyRes.error);
  const body = bodyRes.value;

  try {
    const rlMin = await dbRateLimit(`dm:min:${user.id}`, 20, 60_000);
    if (!rlMin.ok) return fail(429, `发送太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHour = await dbRateLimit(`dm:hour:${user.id}`, 200, 3_600_000);
    if (!rlHour.ok) return fail(429, `发送太频繁，请 ${rlHour.retryAfterSec} 秒后再试`);

    const pool = getPool();
    const uRes = await pool.query<{ id: string; username: string; is_banned: boolean }>(
      'SELECT id, username, is_banned FROM users WHERE username_lower = $1',
      [toRaw.toLowerCase()]
    );
    if (uRes.rowCount === 0 || uRes.rows[0].is_banned) return fail(404, '用户不存在');
    const other = uRes.rows[0];
    const otherId = Number(other.id);
    if (otherId === user.id) return fail(400, '不能给自己发私信');

    const perm = await getSendPermission(user.id, otherId);
    if (!perm.ok) return fail(403, perm.reason || '当前无法发送私信');
    if (await isStrangerLimited(user.id, otherId, perm.isFriend)) {
      return fail(403, '你们还不是好友，对方回复前只能发送 1 条消息');
    }

    if (await hasSensitiveText(body)) {
      return fail(400, '消息包含违规内容，未发送');
    }

    const low = Math.min(user.id, otherId);
    const high = Math.max(user.id, otherId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const conv = await client.query<{ id: string }>(
        `INSERT INTO conversations (user_low, user_high, last_message_at)
         VALUES ($1, $2, now())
         ON CONFLICT (user_low, user_high) DO UPDATE SET last_message_at = now()
         RETURNING id`,
        [low, high]
      );
      const convId = Number(conv.rows[0].id);
      const ins = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO direct_messages (conversation_id, sender_id, body)
         VALUES ($1, $2, $3) RETURNING id, created_at`,
        [convId, user.id, body]
      );
      await client.query('COMMIT');
      return ok(
        {
          message: {
            id: Number(ins.rows[0].id),
            fromMe: true,
            body,
            createdAt: new Date(ins.rows[0].created_at).toISOString(),
            read: false,
          },
          to: other.username,
          isFriend: perm.isFriend,
        },
        201
      );
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('[api/messages POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
