import type { PoolClient } from 'pg';

export const MAX_MENTIONS = 5;
export const EXCERPT_MAX = 120;

const MENTION_RE = /@([^\s@，。！？、,.!?;:：；()（）\[\]【】"“”'‘’<>《》]{1,20})/g;

function isBlockedPrefix(text: string, at: number): boolean {
  if (at <= 0) return false;
  const prev = text[at - 1];
  return /[A-Za-z0-9._-]/.test(prev);
}

export function extractMentionCandidates(text: string): string[] {
  const out: string[] = [];
  MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MENTION_RE.exec(text)) !== null) {
    if (isBlockedPrefix(text, m.index)) continue;
    out.push(m[1]);
  }
  return out;
}

export function splitMentions(text: string): { text: string; mention?: string }[] {
  const parts: { text: string; mention?: string }[] = [];
  let last = 0;
  MENTION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MENTION_RE.exec(text)) !== null) {
    const at = m.index;
    if (isBlockedPrefix(text, at)) continue;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ text: m[0], mention: m[1] });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  if (parts.length === 0) parts.push({ text });
  return parts;
}

export type Queryable = Pick<PoolClient, 'query'>;

export async function createMentionNotifications(
  db: Queryable,
  params: {
    topicId: number;
    replyId: number | null;
    actorUserId: number | null;
    actorName: string;
    body: string;
    excludeUserIds?: Iterable<number>;
  }
): Promise<number> {
  if (params.actorUserId === null) return 0;
  const cands = extractMentionCandidates(params.body);
  if (cands.length === 0) return 0;

  const lowers = [...new Set(cands.map((c) => c.toLowerCase()))];
  const r = await db.query<{ id: string; username_lower: string }>(
    'SELECT id, username_lower FROM users WHERE username_lower = ANY($1::text[]) AND NOT is_banned',
    [lowers]
  );
  if (r.rowCount === 0) return 0;

  const excluded = new Set<number>(params.excludeUserIds ?? []);
  excluded.add(params.actorUserId);

  const excerpt = [...params.body.replace(/\s+/g, ' ').trim()].slice(0, EXCERPT_MAX).join('');
  const byLower = new Map(r.rows.map((x) => [x.username_lower, Number(x.id)]));
  let count = 0;

  for (const lower of lowers) {
    if (count >= MAX_MENTIONS) break;
    const uid = byLower.get(lower);
    if (uid === undefined || excluded.has(uid)) continue;
    const dup = await db.query(
      `SELECT 1 FROM notifications
       WHERE user_id = $1 AND type = 'mention' AND actor_user_id = $2
         AND topic_id = $3 AND reply_id IS NOT DISTINCT FROM $4::bigint
       LIMIT 1`,
      [uid, params.actorUserId, params.topicId, params.replyId]
    );
    if ((dup.rowCount ?? 0) > 0) continue;
    await db.query(
      `INSERT INTO notifications (user_id, type, topic_id, reply_id, actor_name, actor_user_id, excerpt)
       VALUES ($1, 'mention', $2, $3, $4, $5, $6)`,
      [uid, params.topicId, params.replyId, params.actorName, params.actorUserId, excerpt]
    );
    count++;
  }
  return count;
}
