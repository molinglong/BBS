import { NextRequest } from 'next/server';
import net from 'node:net';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminRequest } from '@/lib/adminSession';
import { logAdminAudit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(403, '没有权限');
  const data = await readJson(req);
  const ip = data && typeof data.ip === 'string' ? data.ip.trim() : '';
  if (!ip || net.isIP(ip) === 0) return fail(400, 'IP 格式不正确');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const affected = await client.query<{ topic_id: string }>(
      'SELECT DISTINCT topic_id FROM replies WHERE author_ip = $1',
      [ip]
    );
    const tUpd = await client.query<{ n: number }>(
      `WITH upd AS (UPDATE topics SET is_deleted = true WHERE author_ip = $1 AND NOT is_deleted RETURNING 1)
       SELECT count(*)::int AS n FROM upd`,
      [ip]
    );
    const rUpd = await client.query<{ n: number }>(
      `WITH upd AS (UPDATE replies SET is_deleted = true WHERE author_ip = $1 AND NOT is_deleted RETURNING 1)
       SELECT count(*)::int AS n FROM upd`,
      [ip]
    );
    for (const row of affected.rows) {
      await client.query(
        `UPDATE topics t SET
           reply_count = (SELECT count(*)::int FROM replies r WHERE r.topic_id = t.id AND NOT r.is_deleted AND NOT r.is_pending),
           last_reply_at = COALESCE((SELECT MAX(r.created_at) FROM replies r WHERE r.topic_id = t.id AND NOT r.is_deleted AND NOT r.is_pending), t.created_at)
         WHERE t.id = $1`,
        [row.topic_id]
      );
    }
    await client.query('COMMIT');
    const topics = tUpd.rows[0].n;
    const replies = rUpd.rows[0].n;
    await logAdminAudit('ip_clean', 'ip', null, clientIp(req), `${ip} topics=${topics} replies=${replies}`);
    return ok({ topics, replies });
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    console.error('[api/admin/ip-clean POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  } finally {
    client.release();
  }
}
