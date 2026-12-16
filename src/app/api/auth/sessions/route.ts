import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { hashToken } from '@/lib/auth';
import { USER_COOKIE, userFromRequest } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  const action = data && typeof data.action === 'string' ? data.action : '';
  const token = req.cookies.get(USER_COOKIE)?.value ?? '';
  const currentHash = hashToken(token);

  try {
    const pool = getPool();
    if (action === 'revoke-others') {
      const r = await pool.query('DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2', [
        user.id,
        currentHash,
      ]);
      return ok({ revoked: r.rowCount ?? 0 });
    }
    if (action === 'revoke') {
      const id = Number(data?.id);
      if (!Number.isSafeInteger(id) || id <= 0) return fail(400, '设备不存在');
      const r = await pool.query(
        'DELETE FROM user_sessions WHERE id = $1 AND user_id = $2 AND token_hash <> $3',
        [id, user.id, currentHash]
      );
      if (r.rowCount === 0) return fail(404, '设备不存在或已退出');
      return ok({ revoked: r.rowCount ?? 0 });
    }
    return fail(400, '未知操作');
  } catch (e) {
    console.error('[api/auth/sessions]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
