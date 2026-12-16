import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { hashToken } from '@/lib/auth';
import { userFromRequest } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  const editToken = data && typeof data.editToken === 'string' ? data.editToken : '';
  if (!/^[a-f0-9]{48}$/.test(editToken)) return fail(400, '编辑令牌无效');

  try {
    const rl = await dbRateLimit(`claim:${clientIp(req)}`, 30, 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const hash = hashToken(editToken);
    const pool = getPool();
    const t = await pool.query(
      `UPDATE topics SET user_id = $1, author_name = $2
       WHERE edit_token_hash = $3 AND user_id IS NULL AND NOT is_deleted
       RETURNING id`,
      [user.id, user.username, hash]
    );
    const r = await pool.query(
      `UPDATE replies SET user_id = $1, author_name = $2
       WHERE edit_token_hash = $3 AND user_id IS NULL AND NOT is_deleted
       RETURNING id`,
      [user.id, user.username, hash]
    );
    const topics = t.rowCount ?? 0;
    const replies = r.rowCount ?? 0;
    return ok({ topics, replies, matched: topics + replies > 0 });
  } catch (e) {
    console.error('[api/auth/claim]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
