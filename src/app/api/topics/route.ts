import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { generateEditToken, hashToken } from '@/lib/auth';
import { USER_COOKIE, isBannedSession, userFromRequest } from '@/lib/userAuth';
import { dbRateLimit, peekCooldown, setCooldown } from '@/lib/dbLimit';
import { isRecentDuplicate } from '@/lib/dupCheck';
import { hasSensitiveText } from '@/lib/lexicon';
import { isIpBanned } from '@/lib/bans';
import { isReadOnly } from '@/lib/settings';
import { verifyCapRequest } from '@/lib/cap';
import { notify } from '@/lib/notify';
import { validateId, validateUsername, validateTitle, validateBody, checkBotSignals } from '@/lib/validate';
import { parseAttachmentIds, bindNewAttachments } from '@/lib/uploads';
import { createMentionNotifications } from '@/lib/mentions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  const user = await userFromRequest(req);
  if (!user && (await isBannedSession(req.cookies.get(USER_COOKIE)?.value))) {
    return fail(403, '该账号已被禁用');
  }
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭发帖');
    const rlMin = await dbRateLimit(`topic:min:${ip}`, 5, 60_000);
    if (!rlMin.ok) return fail(429, `发帖太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`topic:hr:${ip}`, 20, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `发帖太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
    if (user) {
      // Per-account quotas: switching IP does not reset the limits.
      const uMin = await dbRateLimit(`topic:umin:${user.id}`, 5, 60_000);
      if (!uMin.ok) return fail(429, `发帖太频繁，请 ${uMin.retryAfterSec} 秒后再试`);
      const uHr = await dbRateLimit(`topic:uhr:${user.id}`, 20, 60 * 60_000);
      if (!uHr.ok) return fail(429, `发帖太频繁，请 ${uHr.retryAfterSec} 秒后再试`);
    }
    const cd = await peekCooldown(`cd:topic:${ip}`);
    if (!cd.ok) return fail(429, `发帖太快，请 ${cd.retryAfterSec} 秒后再试`);
    if (user) {
      const ucd = await peekCooldown(`cd:topic:u:${user.id}`);
      if (!ucd.ok) return fail(429, `发帖太快，请 ${ucd.retryAfterSec} 秒后再试`);
    }
  } catch (e) {
    console.error('[api/topics POST rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const bot = checkBotSignals(data);
  if (bot) return fail(400, bot);

  const categoryId = validateId(data.categoryId);
  if (!categoryId) return fail(400, '请选择板块');
  const username = user
    ? ({ ok: true, value: user.username } as const)
    : validateUsername(data.authorName);
  if (!username.ok) return fail(400, username.error);
  const title = validateTitle(data.title);
  if (!title.ok) return fail(400, title.error);
  const body = validateBody(data.body, 10000, '内容');
  if (!body.ok) return fail(400, body.error);

  const att = parseAttachmentIds(data.attachmentIds);
  if (!att.ok) return fail(400, att.error);
  if (att.ids.length > 0 && !user) return fail(403, '登录后才能上传图片');

  try {
    if (!(await verifyCapRequest(req, data.capToken))) return fail(400, '人机验证失败，请刷新页面后重试');
  } catch (e) {
    console.error('[api/topics POST cap]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const pool = getPool();
  try {
    if (!user && (await hasSensitiveText(username.value))) return fail(400, '该用户名不可用，请换一个');
    const pending = await hasSensitiveText(`${title.value}\n${body.value}`);
    if (await isRecentDuplicate({ kind: 'topic', body: body.value, userId: user?.id ?? null, ip })) {
      return fail(409, '内容与最近发布的重复，请勿刷屏');
    }

    const cat = await pool.query('SELECT id FROM categories WHERE id = $1', [categoryId]);
    if (cat.rowCount === 0) return fail(400, '板块不存在');

    const editToken = generateEditToken();
    const client = await pool.connect();
    let newId = 0;
    try {
      await client.query('BEGIN');
      const r = await client.query<{ id: string }>(
        `INSERT INTO topics (category_id, title, body, author_name, edit_token_hash, is_pending, author_ip, user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [categoryId, title.value, body.value, username.value, hashToken(editToken), pending, ip, user?.id ?? null]
      );
      newId = Number(r.rows[0].id);
      if (att.ids.length > 0 && user) {
        const bindErr = await bindNewAttachments(client, {
          userId: user.id,
          ownerType: 'topic',
          ownerId: newId,
          ids: att.ids,
        });
        if (bindErr) {
          await client.query('ROLLBACK');
          return fail(400, bindErr);
        }
      }
      if (!pending) {
        await createMentionNotifications(client, {
          topicId: newId,
          replyId: null,
          actorUserId: user?.id ?? null,
          actorName: username.value,
          body: body.value,
        });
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
    if (pending) {
      void notify(`[luntan] 新帖待审核 #${newId}：《${title.value}》（作者 ${username.value}）`);
    }
    const seen = user
      ? await dbRateLimit(`seen:topic:u:${user.id}`, 1, 7 * 24 * 60 * 60_000)
      : await dbRateLimit(`seen:topic:${ip}`, 1, 7 * 24 * 60 * 60_000);
    const cdMs = seen.count === 1 ? 30_000 : 15_000;
    await setCooldown(`cd:topic:${ip}`, cdMs);
    if (user) await setCooldown(`cd:topic:u:${user.id}`, cdMs);
    return ok({ id: newId, editToken, pending }, 201);
  } catch (e) {
    console.error('[api/topics POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
