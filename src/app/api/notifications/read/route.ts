import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { getUnreadNotificationCount } from '@/lib/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  try {
    const pool = getPool();
    if (data.all === true) {
      await pool.query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND NOT is_read', [user.id]);
    } else {
      const id = Number(data.id);
      if (!Number.isSafeInteger(id) || id <= 0) return fail(400, '通知不存在');
      await pool.query('UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2 AND NOT is_read', [
        id,
        user.id,
      ]);
    }
    const unread = await getUnreadNotificationCount(user.id);
    return ok({ unread });
  } catch (e) {
    console.error('[api/notifications/read]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
