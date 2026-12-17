import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { getConversations, getMaxDmMessageId, getThread } from '@/lib/dm';
import { getFriendsList, getIncomingFriendRequests } from '@/lib/friends';
import MessagesApp from '@/components/MessagesApp';
import '../messages.css';

export const dynamic = 'force-dynamic';

export default async function MessagesPage({
  params,
}: {
  params: Promise<{ username?: string[] }>;
}) {
  const cookieStore = await cookies();
  const viewer = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  if (!viewer) redirect('/login');

  const p = await params;
  const segs = p.username ?? [];
  if (segs.length > 1) notFound();

  let activeRaw: string | null = null;
  if (segs.length === 1) {
    try {
      activeRaw = decodeURIComponent(segs[0]);
    } catch {
      activeRaw = segs[0];
    }
    activeRaw = activeRaw.trim();
    if (!activeRaw) activeRaw = null;
  }

  const [conversations, initialCursor, threadRes, friends, incoming] = await Promise.all([
    getConversations(viewer.id),
    getMaxDmMessageId(viewer.id),
    activeRaw ? getThread(viewer, activeRaw) : Promise.resolve(null),
    getFriendsList(viewer.id),
    getIncomingFriendRequests(viewer.id),
  ]);

  if (threadRes && threadRes.status !== 'ok') notFound();
  const thread = threadRes && threadRes.status === 'ok' ? threadRes.data : null;
  const active = thread ? thread.counterpart.username : null;

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>私信</span>
      </div>
      <MessagesApp
        key={active ?? ''}
        viewer={{ username: viewer.username }}
        initialConversations={conversations}
        initialActive={active}
        initialThread={thread}
        initialCursor={initialCursor}
        initialFriends={friends.map((f) => ({ username: f.username }))}
        initialIncoming={incoming.map((f) => ({ username: f.username }))}
      />
    </>
  );
}
