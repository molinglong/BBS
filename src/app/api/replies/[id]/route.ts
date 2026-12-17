import { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { USER_COOKIE, isBannedSession, userFromRequest } from '@/lib/userAuth';
import { dbRateLimit } from '@/lib/dbLimit';
import { logAdminAudit } from '@/lib/audit';
import { hasSensitiveText } from '@/lib/lexicon';
import { isAdminSession } from '@/lib/adminSession';
import { isIpBanned } from '@/lib/bans';
import { isReadOnly } from '@/lib/settings';
import { notify } from '@/lib/notify';
import { createReplyNotifications } from '@/lib/notifications';
import {
  ADMIN_COOKIE,
  EDIT_WINDOW_MS,
  tokensMatch,
} from '@/lib/auth';
import { validateId, validateBody } from '@/lib/validate';
import { parseAttachmentIds, reconcileAttachments, deleteImageFile } from '@/lib/uploads';
import { createMentionNotifications } from '@/lib/mentions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ReplyAuthRow = {
  id: string;
  topic_id: string;
  edit_token_hash: string;
  created_at: Date;
  is_deleted: boolean;
  user_id: string | null;
  author_name: string;
};

async function softDeleteReply(client: PoolClient, replyId: number): Promise<boolean> {
  await client.query('BEGIN');
  try {
    const r = await client.query<{ topic_id: string; is_pending: boolean }>(
      'SELECT topic_id, is_pending FROM replies WHERE id = $1 AND NOT is_deleted FOR UPDATE',
      [replyId]
    );
    if (r.rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    const topicId = r.rows[0].topic_id;
    await client.query('UPDATE replies SET is_deleted = true WHERE id = $1 OR parent_id = $1', [replyId]);
    await client.query(
      `UPDATE topics t SET
         reply_count = (
           SELECT count(*)::int FROM replies r2
           WHERE r2.topic_id = t.id AND NOT r2.is_deleted AND NOT r2.is_pending
         ),
         last_reply_at = COALESCE(
           (SELECT MAX(r2.created_at) FROM replies r2 WHERE r2.topic_id = t.id AND NOT r2.is_deleted AND NOT r2.is_pending),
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

async function approveReply(client: PoolClient, replyId: number): Promise<'ok' | 'missing'> {
  await client.query('BEGIN');
  try {
    const r = await client.query<{
      topic_id: string;
      is_pending: boolean;
      parent_id: string | null;
      reply_to_author: string | null;
      body: string;
      author_name: string;
      user_id: string | null;
    }>(
      `SELECT topic_id, is_pending, parent_id, reply_to_author, body, author_name, user_id
       FROM replies WHERE id = $1 AND NOT is_deleted FOR UPDATE`,
      [replyId]
    );
    if (r.rowCount === 0) {
      await client.query('ROLLBACK');
      return 'missing';
    }
    const row = r.rows[0];
    const topicId = row.topic_id;
    if (row.is_pending) {
      await client.query('UPDATE replies SET is_pending = false WHERE id = $1', [replyId]);
      await client.query(
        `UPDATE topics t SET
           reply_count = t.reply_count + 1,
           last_reply_at = GREATEST(t.last_reply_at, (SELECT created_at FROM replies WHERE id = $2))
         WHERE t.id = $1`,
        [topicId, replyId]
      );
      await createReplyNotifications(client, {
        topicId: Number(topicId),
        replyId,
        parentId: row.parent_id === null ? null : Number(row.parent_id),
        replyToAuthor: row.reply_to_author,
        actorUserId: row.user_id === null ? null : Number(row.user_id),
        actorName: row.author_name,
        body: row.body,
      });
    }
    await client.query('COMMIT');
    return 'ok';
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

  const ip = clientIp(req);
  const action = typeof data.action === 'string' ? data.action : null;
  const isAdmin = await isAdminSession(req.cookies.get(ADMIN_COOKIE)?.value, req.headers.get('user-agent') ?? '');

  if (isAdmin && (action === 'delete' || action === 'approve')) {
    const client = await getPool().connect();
    try {
      if (action === 'delete') {
        const deleted = await softDeleteReply(client, replyId);
        if (!deleted) return fail(404, '回复不存在');
        await logAdminAudit('delete', 'reply', replyId, ip);
        return ok();
      }
      const approved = await approveReply(client, replyId);
      if (approved === 'missing') return fail(404, '回复不存在');
      await logAdminAudit('approve', 'reply', replyId, ip);
      return ok();
    } catch (e) {
      console.error('[api/replies PATCH admin]', e);
      return fail(500, '服务器出错了，请稍后再试');
    } finally {
      client.release();
    }
  }

  const user = await userFromRequest(req);
  if (!user && (await isBannedSession(req.cookies.get(USER_COOKIE)?.value))) {
    return fail(403, '该账号已被禁用');
  }
  const editToken = typeof data.editToken === 'string' ? data.editToken : '';
  if (!user && !editToken) return fail(403, '没有权限');

  const pool = getPool();
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭编辑');
    const rl = await dbRateLimit(`editreply:${ip}`, 120, 10 * 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const r = await pool.query<ReplyAuthRow>(
      'SELECT id, topic_id, edit_token_hash, created_at, is_deleted, user_id, author_name FROM replies WHERE id = $1',
      [replyId]
    );
    if (r.rowCount === 0 || r.rows[0].is_deleted) return fail(404, '回复不存在');
    const row = r.rows[0];

    const isOwner = !!user && row.user_id !== null && Number(row.user_id) === user.id;
    if (!isOwner) {
      if (!editToken || !tokensMatch(editToken, row.edit_token_hash)) return fail(403, '没有权限');
      if (Date.now() - new Date(row.created_at).getTime() > EDIT_WINDOW_MS) {
        return fail(403, '已超过 15 分钟，不能再修改');
      }
    }

    if (action === 'delete') {
      if (!isOwner) return fail(403, '仅管理员可删除');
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
    const pending = await hasSensitiveText(body.value);

    const wantsAtt = data.attachmentIds !== undefined;
    if (wantsAtt && !isOwner) return fail(403, '登录后才能管理图片附件');
    const att = parseAttachmentIds(data.attachmentIds);
    if (!att.ok) return fail(400, att.error);

    if (wantsAtt) {
      const client = await pool.connect();
      let removedKeys: string[] = [];
      try {
        await client.query('BEGIN');
        await client.query(
          'UPDATE replies SET body = $2, is_pending = $3, updated_at = now() WHERE id = $1 AND is_deleted = false',
          [replyId, body.value, pending]
        );
        const rec = await reconcileAttachments(client, {
          userId: user?.id ?? null,
          ownerType: 'reply',
          ownerId: replyId,
          ids: att.ids,
        });
        if (rec.error) {
          await client.query('ROLLBACK');
          return fail(400, rec.error);
        }
        removedKeys = rec.removedKeys;
        await client.query('COMMIT');
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch {}
        throw e;
      } finally {
        client.release();
      }
      await Promise.all(removedKeys.map((k) => deleteImageFile(k)));
    } else {
      await pool.query(
        'UPDATE replies SET body = $2, is_pending = $3, updated_at = now() WHERE id = $1 AND is_deleted = false',
        [replyId, body.value, pending]
      );
    }
    if (!pending) {
      await createMentionNotifications(pool, {
        topicId: Number(row.topic_id),
        replyId,
        actorUserId: row.user_id === null ? null : Number(row.user_id),
        actorName: row.author_name,
        body: body.value,
      });
    }
    if (pending) void notify(`[luntan] 回复编辑后待审核 #${replyId}`);
    return ok({ pending });
  } catch (e) {
    console.error('[api/replies PATCH]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
