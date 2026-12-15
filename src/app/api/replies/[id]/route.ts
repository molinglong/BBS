import { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rateLimit';
import {
  ADMIN_COOKIE,
  EDIT_WINDOW_MS,
  isAdminCookie,
  tokensMatch,
} from '@/lib/auth';
import { validateId, validateBody } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ReplyAuthRow = {
  id: string;
  topic_id: string;
  edit_token_hash: string;
  created_at: Date;
  is_deleted: boolean;
};

async function softDeleteReply(client: PoolClient, replyId: number): Promise<boolean> {
  await client.query('BEGIN');
  try {
    const r = await client.query<{ topic_id: string }>(
      'SELECT topic_id FROM replies WHERE id = $1 AND NOT is_deleted FOR UPDATE',
      [replyId]
    );
    if (r.rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    const topicId = r.rows[0].topic_id;
    await client.query('UPDATE replies SET is_deleted = true WHERE id = $1', [replyId]);
    await client.query(
      `UPDATE topics t SET
         reply_count = GREATEST(t.reply_count - 1, 0),
         last_reply_at = COALESCE(
           (SELECT MAX(r2.created_at) FROM replies r2 WHERE r2.topic_id = t.id AND NOT r2.is_deleted),
           t.created_at
         )
       WHERE t.id = $1`,
      [topicId]
    );
    await client.query('COMMIT');
    return true;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw e;
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const { id: idRaw } = await ctx.params;
  const replyId = validateId(idRaw);
  if (!replyId) return fail(404, '回复不存在');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const action = typeof data.action === 'string' ? data.action : null;
  const isAdmin = isAdminCookie(req.cookies.get(ADMIN_COOKIE)?.value);

  if (isAdmin && action === 'delete') {
    const client = await getPool().connect();
    try {
      const deleted = await softDeleteReply(client, replyId);
      if (!deleted) return fail(404, '回复不存在');
      return ok();
    } catch (e) {
      console.error('[api/replies PATCH admin]', e);
      return fail(500, '服务器出错了，请稍后再试');
    } finally {
      client.release();
    }
  }

  const rl = rateLimit(`editreply:${clientIp(req)}`, 120, 10 * 60_000);
  if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

  const editToken = typeof data.editToken === 'string' ? data.editToken : '';
  if (!editToken) return fail(403, '没有权限');

  const pool = getPool();
  try {
    const r = await pool.query<ReplyAuthRow>(
      'SELECT id, topic_id, edit_token_hash, created_at, is_deleted FROM replies WHERE id = $1',
      [replyId]
    );
    if (r.rowCount === 0 || r.rows[0].is_deleted) return fail(404, '回复不存在');
    const row = r.rows[0];
    if (!tokensMatch(editToken, row.edit_token_hash)) return fail(403, '没有权限');
    if (Date.now() - new Date(row.created_at).getTime() > EDIT_WINDOW_MS) {
      return fail(403, '已超过 15 分钟，不能再修改或删除');
    }

    if (action === 'delete') {
      const client = await pool.connect();
      try {
        const deleted = await softDeleteReply(client, replyId);
        if (!deleted) return fail(404, '回复不存在');
        return ok();
      } finally {
        client.release();
      }
    }

    const body = validateBody(data.body, 5000, '回复内容');
    if (!body.ok) return fail(400, body.error);
    await pool.query(
      'UPDATE replies SET body = $2, updated_at = now() WHERE id = $1 AND is_deleted = false',
      [replyId, body.value]
    );
    return ok();
  } catch (e) {
    console.error('[api/replies PATCH]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
