import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { normalizeDmVisibility } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED = new Set(['public', 'users', 'private']);
const DM_ALLOWED = new Set(['all', 'friends', 'following', 'none']);

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');

  const data = await readJson(req);
  const hasFollow = !!data && typeof data.followListVisibility === 'string';
  const hasDm = !!data && typeof data.dmVisibility === 'string';
  if (!hasFollow && !hasDm) return fail(400, '无效的设置');

  const followValue = hasFollow && typeof data?.followListVisibility === 'string' ? data.followListVisibility : '';
  const dmValue = hasDm && typeof data?.dmVisibility === 'string' ? data.dmVisibility : '';
  if (hasFollow && !ALLOWED.has(followValue)) return fail(400, '无效的设置');
  if (hasDm && !DM_ALLOWED.has(dmValue)) return fail(400, '无效的设置');

  try {
    const r = await getPool().query<{ follow_list_visibility: string; dm_visibility: string }>(
      `UPDATE users SET
         follow_list_visibility = CASE WHEN $2::boolean THEN $3 ELSE follow_list_visibility END,
         dm_visibility = CASE WHEN $4::boolean THEN $5 ELSE dm_visibility END
       WHERE id = $1
       RETURNING follow_list_visibility, dm_visibility`,
      [user.id, hasFollow, hasFollow ? followValue : 'public', hasDm, hasDm ? dmValue : 'all']
    );
    return ok({
      followListVisibility: r.rows[0]?.follow_list_visibility ?? 'public',
      dmVisibility: normalizeDmVisibility(r.rows[0]?.dm_visibility),
    });
  } catch (e) {
    console.error('[api/auth/privacy]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
