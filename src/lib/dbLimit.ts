import { getPool } from '@/db';

export type LimitResult = { ok: boolean; retryAfterSec: number; count: number };

function retrySeconds(resetAt: Date): number {
  return Math.max(1, Math.ceil((new Date(resetAt).getTime() - Date.now()) / 1000));
}

function sweep() {
  if (Math.random() > 0.01) return;
  const pool = getPool();
  pool
    .query("DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'")
    .catch(() => {});
  pool
    .query("DELETE FROM cap_nonces WHERE expires_at < now()")
    .catch(() => {});
  pool
    .query("DELETE FROM cap_tokens WHERE expires_at < now()")
    .catch(() => {});
  pool
    .query("UPDATE topics SET author_ip = NULL WHERE author_ip IS NOT NULL AND created_at < now() - interval '30 days'")
    .catch(() => {});
  pool
    .query("UPDATE replies SET author_ip = NULL WHERE author_ip IS NOT NULL AND created_at < now() - interval '30 days'")
    .catch(() => {});
}

export async function dbRateLimit(key: string, limit: number, windowMs: number): Promise<LimitResult> {
  sweep();
  const r = await getPool().query<{ count: number; reset_at: Date }>(
    `INSERT INTO rate_limits (key, count, reset_at)
     VALUES ($1, 1, now() + ($2 * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + ($2 * interval '1 millisecond') ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    [key, windowMs]
  );
  const row = r.rows[0];
  if (row.count > limit) {
    return { ok: false, retryAfterSec: retrySeconds(row.reset_at), count: row.count };
  }
  return { ok: true, retryAfterSec: 0, count: row.count };
}

export async function peekRateLimit(key: string): Promise<{ count: number; resetAt: Date } | null> {
  const r = await getPool().query<{ count: number; reset_at: Date }>(
    'SELECT count, reset_at FROM rate_limits WHERE key = $1',
    [key]
  );
  if (r.rowCount === 0) return null;
  return { count: r.rows[0].count, resetAt: new Date(r.rows[0].reset_at) };
}

export async function deleteRateLimit(key: string): Promise<void> {
  await getPool().query('DELETE FROM rate_limits WHERE key = $1', [key]);
}

export async function peekCooldown(key: string): Promise<{ ok: boolean; retryAfterSec: number }> {
  const row = await peekRateLimit(key);
  if (!row) return { ok: true, retryAfterSec: 0 };
  const remain = row.resetAt.getTime() - Date.now();
  if (remain <= 0) return { ok: true, retryAfterSec: 0 };
  return { ok: false, retryAfterSec: Math.max(1, Math.ceil(remain / 1000)) };
}

export async function setCooldown(key: string, windowMs: number): Promise<void> {
  await getPool().query(
    `INSERT INTO rate_limits (key, count, reset_at)
     VALUES ($1, 1, now() + ($2 * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET count = 1, reset_at = now() + ($2 * interval '1 millisecond')`,
    [key, windowMs]
  );
}
