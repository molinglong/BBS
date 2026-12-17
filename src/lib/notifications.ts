import type { PoolClient } from 'pg';
import { getPool } from '@/db';
import { createMentionNotifications } from './mentions';

const EXCERPT_MAX = 120;

export async function createReplyNotifications(
  client: PoolClient,
  params: {
    topicId: number;
    replyId: number;
    parentId: number | null;
    replyToAuthor: string | null;
    actorUserId: number | null;
    actorName: string;
    body: string;
  }
): Promise<number> {
  const { topicId, replyId, parentId, replyToAuthor, actorUserId, actorName } = params;
  const recipients = new Set<number>();

  const t = await client.query<{ user_id: string | null }>('SELECT user_id FROM topics WHERE id = $1', [topicId]);
  if (t.rowCount && t.rows[0].user_id !== null) recipients.add(Number(t.rows[0].user_id));

  if (parentId !== null) {
    const p = await client.query<{ user_id: string | null }>('SELECT user_id FROM replies WHERE id = $1', [parentId]);
    if (p.rowCount && p.rows[0].user_id !== null) recipients.add(Number(p.rows[0].user_id));
  }

  if (replyToAuthor) {
    const u = await client.query<{ id: string }>('SELECT id FROM users WHERE username_lower = $1', [
      replyToAuthor.toLowerCase(),
    ]);
    if (u.rowCount) recipients.add(Number(u.rows[0].id));
  }

  if (actorUserId !== null) recipients.delete(actorUserId);

  if (recipients.size > 0) {
    const excerpt = [...params.body.replace(/\s+/g, ' ').trim()].slice(0, EXCERPT_MAX).join('');
    for (const uid of recipients) {
      await client.query(
        `INSERT INTO notifications (user_id, topic_id, reply_id, actor_name, actor_user_id, excerpt)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [uid, topicId, replyId, actorName, actorUserId, excerpt]
      );
    }
  }

  // @提及通知：已收到回复通知的人不重复发；编辑/重放去重由 createMentionNotifications 处理
  await createMentionNotifications(client, {
    topicId,
    replyId,
    actorUserId,
    actorName,
    body: params.body,
    excludeUserIds: recipients,
  });

  return recipients.size;
}

export async function getUnreadNotificationCount(userId: number): Promise<number> {
  try {
    const r = await getPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND NOT is_read',
      [userId]
    );
    return r.rows[0]?.n ?? 0;
  } catch (e) {
    console.error('[notifications] unread count failed', e);
    return 0;
  }
}
