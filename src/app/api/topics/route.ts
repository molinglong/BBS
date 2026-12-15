import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rateLimit';
import { generateEditToken, hashToken } from '@/lib/auth';
import { ensurePass, withPassCookie } from '@/lib/pass';
import { validateId, validateUsername, validateTitle, validateBody } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const rl = rateLimit(`topic:${clientIp(req)}`, 30, 10 * 60_000);
  if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const pass = ensurePass(req, data);
  if (!pass.ok) return pass.res;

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
    const cat = await pool.query('SELECT id FROM categories WHERE id = $1', [categoryId]);
    if (cat.rowCount === 0) return fail(400, '板块不存在');

    const editToken = generateEditToken();
    const r = await pool.query<{ id: string }>(
      `INSERT INTO topics (category_id, title, body, author_name, edit_token_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [categoryId, title.value, body.value, username.value, hashToken(editToken)]
    );
    return withPassCookie(ok({ id: Number(r.rows[0].id), editToken }, 201), pass.setCookie);
  } catch (e) {
    console.error('[api/topics POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
