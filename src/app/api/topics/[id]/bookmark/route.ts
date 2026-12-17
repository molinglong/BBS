import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, sameOrigin } from '@/lib/http';
import { dbRateLimit } from '@/lib/dbLimit';
import { userFromRequest } from '@/lib/userAuth';
import { validateId } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(req: NextRequest, ctx: { params: Promise<{ id: string }> }, bookmark: boolean) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const { id: idRaw } = await ctx.params;
  const topicId = validateId(idRaw);
  if (!topicId) return fail(404, '帖子不存在');

  try {
    const rl = await dbRateLimit(`bookmark:${user.id}`, 120, 60_000);
    if (!rl.ok) return fail(429, `操作太频繁，请 ${rl.retryAfterSec} 秒后再试`);

    const pool = getPool();
    if (bookmark) {
      const t = await pool.query(
        'SELECT 1 FROM topics WHERE id = $1 AND NOT is_deleted AND NOT is_pending',
        [topicId]
      );
      if (t.rowCount === 0) return fail(404, '帖子不存在');
      await pool.query(
        `INSERT INTO topic_bookmarks (user_id, topic_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [user.id, topicId]
      );
      return ok({ bookmarked: true });
    }

    await pool.query('DELETE FROM topic_bookmarks WHERE user_id = $1 AND topic_id = $2', [user.id, topicId]);
    return ok({ bookmarked: false });
  } catch (e) {
    console.error('[api/topics bookmark]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(req, ctx, true);
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(req, ctx, false);
}
