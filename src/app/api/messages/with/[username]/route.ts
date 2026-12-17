import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { getThread } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, ctx: { params: Promise<{ username: string }> }) {
  const viewer = await userFromRequest(req);
  if (!viewer) return fail(401, '请先登录');
  try {
    const { username } = await ctx.params;
    const res = await getThread(viewer, username, true);
    if (res.status === 'notfound') return fail(404, '用户不存在');
    if (res.status === 'self') return fail(400, '不能给自己发私信');
    return ok({ thread: res.data });
  } catch (e) {
    console.error('[api/messages/with GET]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
