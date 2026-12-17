import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { formatTime } from '@/lib/format';
import NotificationList, { type NotificationItem } from '@/components/NotificationList';
import './notifications.css';

export const dynamic = 'force-dynamic';

const REPLIES_PER_PAGE = 20;

type NotificationRow = {
  id: string;
  type: string;
  topic_id: string | null;
  reply_id: string | null;
  actor_name: string;
  excerpt: string;
  is_read: boolean;
  created_at: Date;
  topic_title: string | null;
  topic_deleted: boolean | null;
  topic_pending: boolean | null;
  reply_parent_id: string | null;
  reply_is_deleted: boolean | null;
  reply_is_pending: boolean | null;
  reply_pos: number | null;
};

export default async function NotificationsPage() {
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  if (!user) redirect('/login');

  const r = await getPool().query<NotificationRow>(
    `SELECT n.id, n.type, n.topic_id, n.reply_id, n.actor_name, n.excerpt, n.is_read, n.created_at,
            t.title AS topic_title, t.is_deleted AS topic_deleted, t.is_pending AS topic_pending,
            r.parent_id AS reply_parent_id, r.is_deleted AS reply_is_deleted, r.is_pending AS reply_is_pending,
            CASE WHEN r.id IS NULL THEN NULL ELSE (
              SELECT count(*)::int FROM replies r2
              WHERE r2.topic_id = n.topic_id AND r2.parent_id IS NULL AND NOT r2.is_deleted AND NOT r2.is_pending
                AND (r2.created_at < r.created_at OR (r2.created_at = r.created_at AND r2.id <= r.id))
            ) END AS reply_pos
     FROM notifications n
     LEFT JOIN topics t ON t.id = n.topic_id
     LEFT JOIN replies r ON r.id = n.reply_id
     WHERE n.user_id = $1
     ORDER BY n.created_at DESC, n.id DESC
     LIMIT 100`,
    [user.id]
  );

  const items: NotificationItem[] = r.rows.map((row) => {
    if (row.type === 'friend_request' || row.type === 'friend_accept') {
      return {
        id: Number(row.id),
        kind: row.type === 'friend_request' ? 'friend_request' : 'friend_accept',
        unread: !row.is_read,
        actorName: row.actor_name,
        excerpt: '',
        topicTitle: '',
        href: `/u/${encodeURIComponent(row.actor_name)}`,
        createdAtText: formatTime(row.created_at),
      };
    }
    if (row.type === 'follow') {
      return {
        id: Number(row.id),
        kind: 'follow',
        unread: !row.is_read,
        actorName: row.actor_name,
        excerpt: '',
        topicTitle: '',
        href: `/u/${encodeURIComponent(row.actor_name)}`,
        createdAtText: formatTime(row.created_at),
      };
    }
    if (row.type === 'like') {
      const targetAvailable =
        !row.topic_deleted &&
        !row.topic_pending &&
        (row.reply_id === null || (row.reply_is_deleted !== true && row.reply_is_pending !== true));
      let href: string | null = null;
      if (targetAvailable) {
        if (row.reply_id !== null) {
          if (row.reply_parent_id === null) {
            const pos = row.reply_pos ?? 1;
            const page = Math.max(1, Math.ceil(pos / REPLIES_PER_PAGE));
            href = `/t/${row.topic_id}${page > 1 ? `?page=${page}` : ''}#reply-${row.reply_id}`;
          } else {
            href = `/t/${row.topic_id}#reply-${row.reply_id}`;
          }
        } else {
          href = `/t/${row.topic_id}`;
        }
      }
      return {
        id: Number(row.id),
        kind: 'like',
        likeTarget: row.reply_id === null ? 'topic' : 'reply',
        unread: !row.is_read,
        actorName: row.actor_name,
        excerpt: row.excerpt,
        topicTitle: row.topic_title ?? '',
        href,
        createdAtText: formatTime(row.created_at),
      };
    }
    if (row.type === 'mention') {
      const targetAvailable =
        !row.topic_deleted &&
        !row.topic_pending &&
        (row.reply_id === null || (row.reply_is_deleted !== true && row.reply_is_pending !== true));
      let href: string | null = null;
      if (targetAvailable) {
        if (row.reply_id !== null) {
          if (row.reply_parent_id === null) {
            const pos = row.reply_pos ?? 1;
            const page = Math.max(1, Math.ceil(pos / REPLIES_PER_PAGE));
            href = `/t/${row.topic_id}${page > 1 ? `?page=${page}` : ''}#reply-${row.reply_id}`;
          } else {
            href = `/t/${row.topic_id}#reply-${row.reply_id}`;
          }
        } else {
          href = `/t/${row.topic_id}`;
        }
      }
      return {
        id: Number(row.id),
        kind: 'mention',
        unread: !row.is_read,
        actorName: row.actor_name,
        excerpt: row.excerpt,
        topicTitle: row.topic_title ?? '',
        href,
        createdAtText: formatTime(row.created_at),
      };
    }
    let href: string | null = null;
    const available =
      !row.topic_deleted &&
      !row.topic_pending &&
      row.reply_id !== null &&
      row.reply_is_deleted !== true &&
      row.reply_is_pending !== true;
    if (available && row.reply_id) {
      if (row.reply_parent_id === null) {
        const pos = row.reply_pos ?? 1;
        const page = Math.max(1, Math.ceil(pos / REPLIES_PER_PAGE));
        href = `/t/${row.topic_id}${page > 1 ? `?page=${page}` : ''}#reply-${row.reply_id}`;
      } else {
        href = `/t/${row.topic_id}#reply-${row.reply_id}`;
      }
    }
    return {
      id: Number(row.id),
      kind: 'reply',
      unread: !row.is_read,
      actorName: row.actor_name,
      excerpt: row.excerpt,
      topicTitle: row.topic_title ?? '',
      href,
      createdAtText: formatTime(row.created_at),
    };
  });

  const unreadCount = items.filter((i) => i.unread).length;

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>通知</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">
          通知{unreadCount > 0 ? <span className="section-count"> {unreadCount} 未读</span> : null}
        </h1>
      </div>

      {items.length === 0 ? (
        <div className="empty">还没有通知。别人回复你的帖子或回复、提到你、关注你、赞了你的内容时，会在这里提醒你。</div>
      ) : (
        <NotificationList items={items} />
      )}
    </>
  );
}
