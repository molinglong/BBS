import { getPool } from '@/db';
import type { SessionUser } from './userAuth';

export type DmVisibility = 'all' | 'friends' | 'following' | 'none';

export function normalizeDmVisibility(v: unknown): DmVisibility {
  return v === 'friends' || v === 'following' || v === 'none' ? v : 'all';
}

export type ConversationItem = {
  id: number;
  username: string;
  lastBody: string;
  lastAt: string;
  lastFromMe: boolean;
  unread: number;
  isFriend: boolean;
};

export type DmMessage = {
  id: number;
  fromMe: boolean;
  body: string;
  createdAt: string;
  read: boolean;
};

export type ThreadData = {
  counterpart: { username: string };
  messages: DmMessage[];
  canSend: boolean;
  reason: string;
  iBlocked: boolean;
  blockedMe: boolean;
  isFriend: boolean;
};

export type ThreadResult =
  | { status: 'notfound' }
  | { status: 'self' }
  | { status: 'ok'; data: ThreadData };

export type SendPermission = {
  ok: boolean;
  reason: string;
  iBlocked: boolean;
  blockedMe: boolean;
  isFriend: boolean;
};

const MSG_LIMIT = 200;
const CONV_LIMIT = 100;

export async function getConversations(userId: number): Promise<ConversationItem[]> {
  const r = await getPool().query<{
    id: string;
    username: string;
    last_body: string | null;
    last_at: Date;
    last_sender_id: string | null;
    unread: number;
    is_friend: boolean;
  }>(
    `SELECT c.id,
            u.username,
            lm.body AS last_body,
            COALESCE(lm.created_at, c.last_message_at) AS last_at,
            lm.sender_id AS last_sender_id,
            COALESCE((
              SELECT count(*)::int FROM direct_messages d
              WHERE d.conversation_id = c.id AND d.sender_id = u.id AND d.read_at IS NULL
            ), 0) AS unread,
            EXISTS(
              SELECT 1 FROM follows f1
              JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
              WHERE f1.follower_id = $1 AND f1.followee_id = u.id
            ) AS is_friend
     FROM conversations c
     JOIN users u ON u.id = CASE WHEN c.user_low = $1 THEN c.user_high ELSE c.user_low END
     LEFT JOIN LATERAL (
       SELECT body, created_at, sender_id FROM direct_messages
       WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1
     ) lm ON true
     WHERE (c.user_low = $1 OR c.user_high = $1) AND NOT u.is_banned
     ORDER BY c.last_message_at DESC
     LIMIT $2`,
    [userId, CONV_LIMIT]
  );
  return r.rows.map((row) => ({
    id: Number(row.id),
    username: row.username,
    lastBody: row.last_body ?? '',
    lastAt: new Date(row.last_at).toISOString(),
    lastFromMe: row.last_sender_id !== null && Number(row.last_sender_id) === userId,
    unread: row.unread,
    isFriend: row.is_friend,
  }));
}

export async function getUnreadDmCount(userId: number): Promise<number> {
  try {
    const r = await getPool().query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM direct_messages d
       JOIN conversations c ON c.id = d.conversation_id
       JOIN users s ON s.id = d.sender_id
       WHERE d.read_at IS NULL AND d.sender_id <> $1 AND NOT s.is_banned AND (c.user_low = $1 OR c.user_high = $1)`,
      [userId]
    );
    return r.rows[0]?.n ?? 0;
  } catch (e) {
    console.error('[dm] unread count failed', e);
    return 0;
  }
}

export async function getMaxDmMessageId(userId: number): Promise<number> {
  const r = await getPool().query<{ max_id: string | null }>(
    `SELECT max(d.id) AS max_id
     FROM direct_messages d JOIN conversations c ON c.id = d.conversation_id
     WHERE c.user_low = $1 OR c.user_high = $1`,
    [userId]
  );
  return r.rows[0]?.max_id ? Number(r.rows[0].max_id) : 0;
}

export async function getSendPermission(senderId: number, recipientId: number): Promise<SendPermission> {
  const r = await getPool().query<{
    is_banned: boolean;
    dm_visibility: string;
    i_blocked: boolean;
    blocked_me: boolean;
    recipient_follows_sender: boolean;
    is_friend: boolean;
  }>(
    `SELECT u.is_banned, u.dm_visibility,
            EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2) AS i_blocked,
            EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id = $2 AND blocked_id = $1) AS blocked_me,
            EXISTS(SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS recipient_follows_sender,
            EXISTS(
              SELECT 1 FROM follows f1
              JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
              WHERE f1.follower_id = $1 AND f1.followee_id = $2
            ) AS is_friend
     FROM users u WHERE u.id = $2`,
    [senderId, recipientId]
  );
  if (r.rowCount === 0) {
    return { ok: false, reason: '用户不存在', iBlocked: false, blockedMe: false, isFriend: false };
  }
  const row = r.rows[0];
  const iBlocked = row.i_blocked;
  const blockedMe = row.blocked_me;
  const isFriend = !!row.is_friend;
  if (row.is_banned) {
    return { ok: false, reason: '该用户已被禁用', iBlocked, blockedMe, isFriend };
  }
  if (iBlocked) {
    return { ok: false, reason: '你已拉黑对方，取消拉黑后才能发送', iBlocked, blockedMe, isFriend };
  }
  if (blockedMe) {
    return { ok: false, reason: '对方当前不接收你的私信', iBlocked, blockedMe, isFriend };
  }
  const visibility = normalizeDmVisibility(row.dm_visibility);
  if (
    visibility === 'none' ||
    (visibility === 'following' && !row.recipient_follows_sender) ||
    (visibility === 'friends' && !isFriend)
  ) {
    return { ok: false, reason: '对方当前不接收你的私信', iBlocked, blockedMe, isFriend };
  }
  return { ok: true, reason: '', iBlocked, blockedMe, isFriend };
}

/**
 * 陌生人打招呼限制：非好友时，若对方从未回复（本会话无对方消息）且我已发过至少 1 条，
 * 则不能继续发送；对方回复后解锁。
 */
export async function isStrangerLimited(senderId: number, recipientId: number, isFriend: boolean): Promise<boolean> {
  if (isFriend) return false;
  const low = Math.min(senderId, recipientId);
  const high = Math.max(senderId, recipientId);
  const r = await getPool().query<{ mine: number; theirs: number }>(
    `SELECT
       (SELECT count(*)::int FROM direct_messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE c.user_low = $1 AND c.user_high = $2 AND m.sender_id = $3) AS mine,
       (SELECT count(*)::int FROM direct_messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE c.user_low = $1 AND c.user_high = $2 AND m.sender_id = $4) AS theirs`,
    [low, high, senderId, recipientId]
  );
  const row = r.rows[0];
  if (!row) return false;
  return row.mine >= 1 && row.theirs === 0;
}

export async function getThread(
  viewer: SessionUser,
  rawUsername: string,
  markRead = false
): Promise<ThreadResult> {
  let username = rawUsername;
  try {
    username = decodeURIComponent(rawUsername);
  } catch {}
  username = username.trim();
  if (!username) return { status: 'notfound' };

  const pool = getPool();
  const uRes = await pool.query<{ id: string; username: string; is_banned: boolean }>(
    'SELECT id, username, is_banned FROM users WHERE username_lower = $1',
    [username.toLowerCase()]
  );
  if (uRes.rowCount === 0) return { status: 'notfound' };
  const other = uRes.rows[0];
  const otherId = Number(other.id);
  if (otherId === viewer.id) return { status: 'self' };
  if (other.is_banned) return { status: 'notfound' };

  const low = Math.min(viewer.id, otherId);
  const high = Math.max(viewer.id, otherId);
  const convRes = await pool.query<{ id: string }>(
    'SELECT id FROM conversations WHERE user_low = $1 AND user_high = $2',
    [low, high]
  );

  let messages: DmMessage[] = [];
  if (convRes.rowCount && convRes.rowCount > 0) {
    const convId = Number(convRes.rows[0].id);
    if (markRead) {
      await pool.query(
        `UPDATE direct_messages SET read_at = now()
         WHERE conversation_id = $1 AND sender_id = $2 AND read_at IS NULL`,
        [convId, otherId]
      );
    }
    const mRes = await pool.query<{
      id: string;
      sender_id: string;
      body: string;
      created_at: Date;
      read_at: Date | null;
    }>(
      `SELECT id, sender_id, body, created_at, read_at FROM (
         SELECT id, sender_id, body, created_at, read_at
         FROM direct_messages WHERE conversation_id = $1
         ORDER BY id DESC LIMIT $2
       ) x ORDER BY id ASC`,
      [convId, MSG_LIMIT]
    );
    messages = mRes.rows.map((m) => ({
      id: Number(m.id),
      fromMe: Number(m.sender_id) === viewer.id,
      body: m.body,
      createdAt: new Date(m.created_at).toISOString(),
      read: m.read_at !== null,
    }));
  }

  const perm = await getSendPermission(viewer.id, otherId);
  const strangerLimited = perm.ok ? await isStrangerLimited(viewer.id, otherId, perm.isFriend) : false;
  const canSend = perm.ok && !strangerLimited;
  const reason = !perm.ok
    ? perm.reason
    : strangerLimited
      ? '你们还不是好友，对方回复前只能发送 1 条消息'
      : '';
  return {
    status: 'ok',
    data: {
      counterpart: { username: other.username },
      messages,
      canSend,
      reason,
      iBlocked: perm.iBlocked,
      blockedMe: perm.blockedMe,
      isFriend: perm.isFriend,
    },
  };
}

export async function markThreadRead(viewerId: number, otherId: number): Promise<void> {
  const low = Math.min(viewerId, otherId);
  const high = Math.max(viewerId, otherId);
  await getPool().query(
    `UPDATE direct_messages SET read_at = now()
     WHERE sender_id = $1 AND read_at IS NULL
       AND conversation_id = (SELECT id FROM conversations WHERE user_low = $2 AND user_high = $3)`,
    [otherId, low, high]
  );
}
