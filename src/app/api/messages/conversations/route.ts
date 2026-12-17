import { NextRequest } from 'next/server';
import { ok, fail } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { getConversations } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录');
  try {
    const conversations = await getConversations(user.id);
    return ok({ conversations });
  } catch (e) {
    console.error('[api/messages/conversations GET]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
