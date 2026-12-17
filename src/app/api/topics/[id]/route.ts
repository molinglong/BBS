import { NextRequest } from 'next/server';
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
import {
  ADMIN_COOKIE,
  EDIT_WINDOW_MS,
  tokensMatch,
} from '@/lib/auth';
import { validateId, validateTitle, validateBody } from '@/lib/validate';
import { parseAttachmentIds, reconcileAttachments, deleteImageFile } from '@/lib/uploads';
import { createMentionNotifications } from '@/lib/mentions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ADMIN_ACTIONS: Record<string, string> = {
  pin: 'UPDATE topics SET is_pinned = true WHERE id = $1',
  unpin: 'UPDATE topics SET is_pinned = false WHERE id = $1',
  lock: 'UPDATE topics SET is_locked = true WHERE id = $1',
  unlock: 'UPDATE topics SET is_locked = false WHERE id = $1',
  delete: 'UPDATE topics SET is_deleted = true WHERE id = $1',
  restore: 'UPDATE topics SET is_deleted = false WHERE id = $1',
  approve: 'UPDATE topics SET is_pending = false WHERE id = $1',
};

type TopicAuthRow = {
  id: string;
  edit_token_hash: string;
  created_at: Date;
  is_deleted: boolean;
  user_id: string | null;
  author_name: string;
};

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const { id: idRaw } = await ctx.params;
  const topicId = validateId(idRaw);
  if (!topicId) return fail(404, '帖子不存在');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const ip = clientIp(req);
  const action = typeof data.action === 'string' ? data.action : null;
  const isAdmin = await isAdminSession(req.cookies.get(ADMIN_COOKIE)?.value, req.headers.get('user-agent') ?? '');
  const pool = getPool();

  if (isAdmin && action && action in ADMIN_ACTIONS) {
    try {
      if (action === 'approve') {
        const t = await pool.query<{ body: string; author_name: string; user_id: string | null }>(
          'SELECT body, author_name, user_id FROM topics WHERE id = $1',
          [topicId]
        );
        if (t.rowCount === 0) return fail(404, '帖子不存在');
        const r = await pool.query(ADMIN_ACTIONS[action], [topicId]);
        if (r.rowCount === 0) return fail(404, '帖子不存在');
        const tr = t.rows[0];
        await createMentionNotifications(pool, {
          topicId,
          replyId: null,
          actorUserId: tr.user_id === null ? null : Number(tr.user_id),
          actorName: tr.author_name,
          body: tr.body,
        });
      } else {
        const r = await pool.query(ADMIN_ACTIONS[action], [topicId]);
        if (r.rowCount === 0) return fail(404, '帖子不存在');
      }
      await logAdminAudit(action, 'topic', topicId, ip);
      return ok();
    } catch (e) {
      console.error('[api/topics PATCH admin]', e);
      return fail(500, '服务器出错了，请稍后再试');
    }
  }

  const user = await userFromRequest(req);
  if (!user && (await isBannedSession(req.cookies.get(USER_COOKIE)?.value))) {
    return fail(403, '该账号已被禁用');
  }
  const editToken = typeof data.editToken === 'string' ? data.editToken : '';
  if (!user && !editToken) return fail(403, '没有权限');

  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭编辑');
    const rl = await dbRateLimit(`edittopic:${ip}`, 120, 10 * 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const r = await pool.query<TopicAuthRow>(
      'SELECT id, edit_token_hash, created_at, is_deleted, user_id, author_name FROM topics WHERE id = $1',
      [topicId]
    );
    if (r.rowCount === 0 || r.rows[0].is_deleted) return fail(404, '帖子不存在');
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
      await pool.query(
        'UPDATE topics SET is_deleted = true, updated_at = now() WHERE id = $1 AND is_deleted = false',
        [topicId]
      );
      return ok();
    }

    const title = validateTitle(data.title);
    if (!title.ok) return fail(400, title.error);
    const body = validateBody(data.body, 10000, '内容');
    if (!body.ok) return fail(400, body.error);

    const pending = await hasSensitiveText(`${title.value}\n${body.value}`);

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
          'UPDATE topics SET title = $2, body = $3, is_pending = $4, updated_at = now() WHERE id = $1 AND is_deleted = false',
          [topicId, title.value, body.value, pending]
        );
        const rec = await reconcileAttachments(client, {
          userId: user?.id ?? null,
          ownerType: 'topic',
          ownerId: topicId,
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
        'UPDATE topics SET title = $2, body = $3, is_pending = $4, updated_at = now() WHERE id = $1 AND is_deleted = false',
        [topicId, title.value, body.value, pending]
      );
    }
    if (!pending) {
      await createMentionNotifications(pool, {
        topicId,
        replyId: null,
        actorUserId: row.user_id === null ? null : Number(row.user_id),
        actorName: row.author_name,
        body: body.value,
      });
    }
    if (pending) void notify(`[luntan] 帖子编辑后待审核 #${topicId}：《${title.value}》`);
    return ok({ pending });
  } catch (e) {
    console.error('[api/topics PATCH]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
