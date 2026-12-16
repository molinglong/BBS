import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED = new Set(['public', 'users', 'private']);

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  const value = data && typeof data.followListVisibility === 'string' ? data.followListVisibility : '';
  if (!ALLOWED.has(value)) return fail(400, '无效的设置');

  try {
    await getPool().query('UPDATE users SET follow_list_visibility = $2 WHERE id = $1', [user.id, value]);
    return ok({ followListVisibility: value });
  } catch (e) {
    console.error('[api/auth/privacy]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
