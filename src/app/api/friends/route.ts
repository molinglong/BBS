import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { getFriendsList, getIncomingFriendRequests } from '@/lib/friends';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');
  try {
    const [friends, incoming] = await Promise.all([
      getFriendsList(user.id),
      getIncomingFriendRequests(user.id),
    ]);
    return ok({
      friends: friends.map((f) => ({ username: f.username })),
      incoming: incoming.map((f) => ({ username: f.username })),
    });
  } catch (e) {
    console.error('[api/friends GET]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
