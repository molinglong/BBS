import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { generateEditToken, hashToken } from '@/lib/auth';
import { dbRateLimit, peekCooldown, setCooldown } from '@/lib/dbLimit';
import { hasSensitiveText } from '@/lib/lexicon';
import { validateId, validateUsername, validateTitle, validateBody, checkBotSignals } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  try {
    const rlMin = await dbRateLimit(`topic:min:${ip}`, 5, 60_000);
    if (!rlMin.ok) return fail(429, `发帖太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`topic:hr:${ip}`, 20, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `发帖太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
    const cd = await peekCooldown(`cd:topic:${ip}`);
    if (!cd.ok) return fail(429, `发帖太快，请 ${cd.retryAfterSec} 秒后再试`);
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
  const username = validateUsername(data.authorName);
  if (!username.ok) return fail(400, username.error);
  const title = validateTitle(data.title);
  if (!title.ok) return fail(400, title.error);
  const body = validateBody(data.body, 10000, '内容');
  if (!body.ok) return fail(400, body.error);

  const pool = getPool();
  try {
    if (await hasSensitiveText(username.value)) return fail(400, '该用户名不可用，请换一个');
    const pending = await hasSensitiveText(`${title.value}\n${body.value}`);

    const cat = await pool.query('SELECT id FROM categories WHERE id = $1', [categoryId]);
    if (cat.rowCount === 0) return fail(400, '板块不存在');

    const editToken = generateEditToken();
    const r = await pool.query<{ id: string }>(
      `INSERT INTO topics (category_id, title, body, author_name, edit_token_hash, is_pending)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [categoryId, title.value, body.value, username.value, hashToken(editToken), pending]
    );
    const seen = await dbRateLimit(`seen:topic:${ip}`, 1, 7 * 24 * 60 * 60_000);
    await setCooldown(`cd:topic:${ip}`, seen.count === 1 ? 30_000 : 15_000);
    return ok({ id: Number(r.rows[0].id), editToken, pending }, 201);
  } catch (e) {
    console.error('[api/topics POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
