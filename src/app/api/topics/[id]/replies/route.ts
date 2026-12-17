import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { generateEditToken, hashToken } from '@/lib/auth';
import { USER_COOKIE, isBannedSession, userFromRequest } from '@/lib/userAuth';
import { dbRateLimit } from '@/lib/dbLimit';
import { isRecentDuplicate } from '@/lib/dupCheck';
import { hasSensitiveText } from '@/lib/lexicon';
import { isIpBanned } from '@/lib/bans';
import { isReadOnly } from '@/lib/settings';
import { verifyCapRequest } from '@/lib/cap';
import { createReplyNotifications } from '@/lib/notifications';
import { notify } from '@/lib/notify';
import { validateId, validateUsername, validateBody, checkBotSignals } from '@/lib/validate';
import { parseAttachmentIds, bindNewAttachments } from '@/lib/uploads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const { id: idRaw } = await ctx.params;
  const topicId = validateId(idRaw);
  if (!topicId) return fail(404, '帖子不存在');

  const ip = clientIp(req);
  const user = await userFromRequest(req);
  if (!user && (await isBannedSession(req.cookies.get(USER_COOKIE)?.value))) {
    return fail(403, '该账号已被禁用');
  }
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭回复');
    const rlMin = await dbRateLimit(`reply:min:${ip}`, 15, 60_000);
    if (!rlMin.ok) return fail(429, `回复太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`reply:hr:${ip}`, 100, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `回复太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
    if (user) {
      // Per-account quotas: switching IP does not reset the limits.
      const uMin = await dbRateLimit(`reply:umin:${user.id}`, 15, 60_000);
      if (!uMin.ok) return fail(429, `回复太频繁，请 ${uMin.retryAfterSec} 秒后再试`);
      const uHr = await dbRateLimit(`reply:uhr:${user.id}`, 100, 60 * 60_000);
      if (!uHr.ok) return fail(429, `回复太频繁，请 ${uHr.retryAfterSec} 秒后再试`);
    }
  } catch (e) {
    console.error('[api/topics replies POST rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const bot = checkBotSignals(data);
  if (bot) return fail(400, bot);

  const username = user
    ? ({ ok: true, value: user.username } as const)
    : validateUsername(data.authorName);
  if (!username.ok) return fail(400, username.error);
  const body = validateBody(data.body, 5000, '回复内容');
  if (!body.ok) return fail(400, body.error);

  const att = parseAttachmentIds(data.attachmentIds);
  if (!att.ok) return fail(400, att.error);
  if (att.ids.length > 0 && !user) return fail(403, '登录后才能上传图片');

  let parentId: number | null = null;
  if (data.parentId !== undefined && data.parentId !== null && data.parentId !== '') {
    const parsedParent = validateId(String(data.parentId));
    if (!parsedParent) return fail(400, '目标楼层不存在');
    parentId = parsedParent;
  }
  if (parentId !== null && att.ids.length > 0) return fail(400, '楼中楼回复暂不支持图片');

  let replyToAuthor: string | null = null;
  if (parentId && typeof data.replyToAuthor === 'string') {
    const trimmed = data.replyToAuthor.trim();
    if (trimmed.length > 0 && trimmed.length <= 20) {
      replyToAuthor = trimmed;
    }
  }

  try {
    if (!(await verifyCapRequest(req, data.capToken))) return fail(400, '人机验证失败，请刷新页面后重试');
  } catch (e) {
    console.error('[api/topics replies POST cap]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  let pending = false;
  try {
    if (!user && (await hasSensitiveText(username.value))) return fail(400, '该用户名不可用，请换一个');
    pending = await hasSensitiveText(body.value);
  } catch (e) {
    console.error('[api/topics replies POST lexicon]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  try {
    if (await isRecentDuplicate({ kind: 'reply', body: body.value, userId: user?.id ?? null, ip })) {
      return fail(409, '内容与最近发布的重复，请勿刷屏');
    }
  } catch (e) {
    console.error('[api/topics replies POST dup]', e);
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

    if (parentId !== null) {
      const pRes = await client.query<{ id: string; topic_id: string; parent_id: string | null; is_deleted: boolean; is_pending: boolean }>(
        'SELECT id, topic_id, parent_id, is_deleted, is_pending FROM replies WHERE id = $1',
        [parentId]
      );
      if (
        pRes.rowCount === 0 ||
        Number(pRes.rows[0].topic_id) !== topicId ||
        pRes.rows[0].is_deleted ||
        pRes.rows[0].is_pending ||
        pRes.rows[0].parent_id !== null
      ) {
        await client.query('ROLLBACK');
        return fail(400, '目标楼层不存在或不可回复');
      }
    }

    const editToken = generateEditToken();
    const r = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO replies (topic_id, parent_id, reply_to_author, body, author_name, edit_token_hash, is_pending, author_ip, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      [topicId, parentId, replyToAuthor, body.value, username.value, hashToken(editToken), pending, ip, user?.id ?? null]
    );

    if (att.ids.length > 0 && user) {
      const bindErr = await bindNewAttachments(client, {
        userId: user.id,
        ownerType: 'reply',
        ownerId: Number(r.rows[0].id),
        ids: att.ids,
      });
      if (bindErr) {
        await client.query('ROLLBACK');
        return fail(400, bindErr);
      }
    }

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

    let topReplyCount = replyCount;
    let subCount = 0;
    if (parentId === null) {
      const tc = await client.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM replies WHERE topic_id = $1 AND parent_id IS NULL AND NOT is_deleted AND NOT is_pending',
        [topicId]
      );
      topReplyCount = tc.rows[0].n;
    } else {
      const sc = await client.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM replies WHERE parent_id = $1 AND NOT is_deleted AND NOT is_pending',
        [parentId]
      );
      subCount = sc.rows[0].n;
    }

    if (!pending) {
      await createReplyNotifications(client, {
        topicId,
        replyId: Number(r.rows[0].id),
        parentId,
        replyToAuthor,
        actorUserId: user?.id ?? null,
        actorName: username.value,
        body: body.value,
      });
    }

    await client.query('COMMIT');
    if (pending) {
      void notify(`[luntan] 新回复待审核 #${r.rows[0].id}（帖子 #${topicId}，作者 ${username.value}）`);
    }
    return ok(
      {
        id: Number(r.rows[0].id),
        parentId,
        replyToAuthor,
        authorName: username.value,
        isUser: !!user,
        body: body.value,
        createdAt: r.rows[0].created_at.toISOString(),
        editToken,
        replyCount,
        topReplyCount,
        subCount,
        pending,
      },
      201
    );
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
