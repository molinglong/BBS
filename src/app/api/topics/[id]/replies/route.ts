import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { generateEditToken, hashToken } from '@/lib/auth';
import { dbRateLimit } from '@/lib/dbLimit';
import { hasSensitiveText } from '@/lib/lexicon';
import { validateId, validateUsername, validateBody, checkBotSignals } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const { id: idRaw } = await ctx.params;
  const topicId = validateId(idRaw);
  if (!topicId) return fail(404, '帖子不存在');

  const ip = clientIp(req);
  try {
    const rlMin = await dbRateLimit(`reply:min:${ip}`, 15, 60_000);
    if (!rlMin.ok) return fail(429, `回复太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`reply:hr:${ip}`, 100, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `回复太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
  } catch (e) {
    console.error('[api/topics replies POST rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const bot = checkBotSignals(data);
  if (bot) return fail(400, bot);

  const username = validateUsername(data.authorName);
  if (!username.ok) return fail(400, username.error);
  const body = validateBody(data.body, 5000, '回复内容');
  if (!body.ok) return fail(400, body.error);

  let pending = false;
  try {
    if (await hasSensitiveText(username.value)) return fail(400, '该用户名不可用，请换一个');
    pending = await hasSensitiveText(body.value);
  } catch (e) {
    console.error('[api/topics replies POST lexicon]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const t = await client.query<{ id: string; is_locked: boolean; is_deleted: boolean; reply_count: number }>(
      'SELECT id, is_locked, is_deleted, reply_count FROM topics WHERE id = $1 FOR UPDATE',
      [topicId]
    );
    if (t.rowCount === 0 || t.rows[0].is_deleted) {
      await client.query('ROLLBACK');
      return fail(404, '帖子不存在');
    }
    if (t.rows[0].is_locked) {
      await client.query('ROLLBACK');
      return fail(403, '帖子已锁定，不能回复');
    }

    const editToken = generateEditToken();
    const r = await client.query<{ id: string }>(
      `INSERT INTO replies (topic_id, body, author_name, edit_token_hash, is_pending)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [topicId, body.value, username.value, hashToken(editToken), pending]
    );
    let replyCount = t.rows[0].reply_count;
    if (!pending) {
      const u = await client.query<{ reply_count: number }>(
        `UPDATE topics SET reply_count = reply_count + 1, last_reply_at = now()
         WHERE id = $1
         RETURNING reply_count`,
        [topicId]
      );
      replyCount = u.rows[0].reply_count;
    }
    await client.query('COMMIT');
    return ok({ id: Number(r.rows[0].id), editToken, replyCount, pending }, 201);
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    console.error('[api/topics replies POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  } finally {
    client.release();
  }
}
