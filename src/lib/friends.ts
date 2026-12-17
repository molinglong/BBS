import { getPool } from '@/db';

export type FriendState = {
  following: boolean;
  followsYou: boolean;
  friend: boolean;
  outgoingPending: boolean;
  incomingPending: boolean;
};

export type FriendUser = { id: number; username: string };

export async function getFriendState(viewerId: number, targetId: number): Promise<FriendState> {
  const r = await getPool().query<{
    following: boolean;
    follows_you: boolean;
    outgoing_pending: boolean;
    incoming_pending: boolean;
  }>(
    `SELECT
       EXISTS(SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2) AS following,
       EXISTS(SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS follows_you,
       EXISTS(SELECT 1 FROM friend_requests WHERE from_id = $1 AND to_id = $2) AS outgoing_pending,
       EXISTS(SELECT 1 FROM friend_requests WHERE from_id = $2 AND to_id = $1) AS incoming_pending`,
    [viewerId, targetId]
  );
  const row = r.rows[0];
  const following = !!row?.following;
  const followsYou = !!row?.follows_you;
  return {
    following,
    followsYou,
    friend: following && followsYou,
    outgoingPending: !!row?.outgoing_pending,
    incomingPending: !!row?.incoming_pending,
  };
}

export async function getFriendCount(userId: number): Promise<number> {
  const r = await getPool().query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM follows f1
     JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
     JOIN users u ON u.id = f1.followee_id
     WHERE f1.follower_id = $1 AND NOT u.is_banned`,
    [userId]
  );
  return r.rows[0]?.n ?? 0;
}

export async function getFriendsList(userId: number): Promise<FriendUser[]> {
  const r = await getPool().query<{ id: string; username: string }>(
    `SELECT u.id, u.username
     FROM follows f1
     JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
     JOIN users u ON u.id = f1.followee_id
     WHERE f1.follower_id = $1 AND NOT u.is_banned
     ORDER BY f1.created_at DESC, u.id DESC
     LIMIT 500`,
    [userId]
  );
  return r.rows.map((row) => ({ id: Number(row.id), username: row.username }));
}

export async function getIncomingFriendRequests(userId: number): Promise<FriendUser[]> {
  const r = await getPool().query<{ id: string; username: string }>(
    `SELECT u.id, u.username
     FROM friend_requests fr
     JOIN users u ON u.id = fr.from_id
     WHERE fr.to_id = $1 AND NOT u.is_banned
     ORDER BY fr.created_at DESC, u.id DESC
     LIMIT 100`,
    [userId]
  );
  return r.rows.map((row) => ({ id: Number(row.id), username: row.username }));
}
