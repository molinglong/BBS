import { getPool } from '@/db';

// Identical-content flood guard: same identity (account, or guest IP) posting
// the same normalized text again within this window is rejected.
export const DUP_WINDOW_MS = 10 * 60_000;
const MIN_NORMALIZED_LEN = 8;

export function normalizeForDup(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

export async function isRecentDuplicate(opts: {
  kind: 'topic' | 'reply';
  body: string;
  userId?: number | null;
  ip: string;
}): Promise<boolean> {
  const target = normalizeForDup(opts.body);
  if (target.length < MIN_NORMALIZED_LEN) return false;
  const pool = getPool();
  let rows: { body: string }[];
  if (opts.kind === 'topic') {
    const r = opts.userId
      ? await pool.query<{ body: string }>(
          `SELECT body FROM topics
           WHERE user_id = $1 AND NOT is_deleted AND NOT is_pending
             AND created_at > now() - ($2 * interval '1 millisecond')
           ORDER BY id DESC LIMIT 50`,
          [opts.userId, DUP_WINDOW_MS]
        )
      : await pool.query<{ body: string }>(
          `SELECT body FROM topics
           WHERE user_id IS NULL AND author_ip = $1 AND NOT is_deleted AND NOT is_pending
             AND created_at > now() - ($2 * interval '1 millisecond')
           ORDER BY id DESC LIMIT 50`,
          [opts.ip, DUP_WINDOW_MS]
        );
    rows = r.rows;
  } else {
    // Replies only count when their parent topic is still alive and public.
    const r = opts.userId
      ? await pool.query<{ body: string }>(
          `SELECT rp.body FROM replies rp JOIN topics t ON t.id = rp.topic_id
           WHERE rp.user_id = $1 AND NOT rp.is_deleted AND NOT rp.is_pending AND NOT t.is_deleted
             AND rp.created_at > now() - ($2 * interval '1 millisecond')
           ORDER BY rp.id DESC LIMIT 50`,
          [opts.userId, DUP_WINDOW_MS]
        )
      : await pool.query<{ body: string }>(
          `SELECT rp.body FROM replies rp JOIN topics t ON t.id = rp.topic_id
           WHERE rp.user_id IS NULL AND rp.author_ip = $1 AND NOT rp.is_deleted AND NOT rp.is_pending AND NOT t.is_deleted
             AND rp.created_at > now() - ($2 * interval '1 millisecond')
           ORDER BY rp.id DESC LIMIT 50`,
          [opts.ip, DUP_WINDOW_MS]
        );
    rows = r.rows;
  }
  return rows.some((row) => normalizeForDup(row.body) === target);
}
