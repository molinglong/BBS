import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { markThreadRead } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  const viewer = await userFromRequest(req);
  if (!viewer) return fail(401, '请先登录');
  const data = await readJson(req);
  const name = data && typeof data.username === 'string' ? data.username.trim() : '';
  if (!name || name.length > 40) return fail(400, '参数错误');
  try {
    const r = await getPool().query<{ id: string }>(
      'SELECT id FROM users WHERE username_lower = $1',
      [name.toLowerCase()]
    );
    if (r.rowCount === 0) return fail(404, '用户不存在');
    await markThreadRead(viewer.id, Number(r.rows[0].id));
    return ok({});
  } catch (e) {
    console.error('[api/messages/read POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
