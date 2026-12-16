import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail } from '@/lib/http';
import { validateId } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

type SubReplyRow = {
  id: string;
  author_name: string;
  reply_to_author: string | null;
  body: string;
  created_at: Date;
  updated_at: Date;
  user_id: string | null;
};

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id: idRaw } = await ctx.params;
  const parentId = validateId(idRaw);
  if (!parentId) return fail(404, '楼层不存在');

  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, parseInt(sp.get('page') ?? '1', 10) || 1);
  const limitRaw = parseInt(sp.get('limit') ?? String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT;
  const limit = Math.min(Math.max(1, limitRaw), MAX_LIMIT);

  try {
    const pool = getPool();
    const pRes = await pool.query<{ id: string; is_deleted: boolean; is_pending: boolean }>(
      'SELECT id, is_deleted, is_pending FROM replies WHERE id = $1 AND parent_id IS NULL',
      [parentId]
    );
    if (pRes.rowCount === 0 || pRes.rows[0].is_deleted || pRes.rows[0].is_pending) {
      return fail(404, '楼层不存在');
    }

    const countRes = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM replies WHERE parent_id = $1 AND NOT is_deleted AND NOT is_pending',
      [parentId]
    );
    const total = countRes.rows[0].n;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const curPage = Math.min(page, totalPages);

    const rowsRes = await pool.query<SubReplyRow>(
      `SELECT id, author_name, reply_to_author, body, created_at, updated_at, user_id
       FROM replies
       WHERE parent_id = $1 AND NOT is_deleted AND NOT is_pending
       ORDER BY created_at ASC, id ASC
       LIMIT $2 OFFSET $3`,
      [parentId, limit, (curPage - 1) * limit]
    );

    return ok({
      items: rowsRes.rows.map((r) => ({
        id: Number(r.id),
        authorName: r.author_name,
        userId: r.user_id === null ? null : Number(r.user_id),
        replyToAuthor: r.reply_to_author,
        body: r.body,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
      total,
      page: curPage,
      totalPages,
      limit,
    });
  } catch (e) {
    console.error('[api/replies children GET]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
