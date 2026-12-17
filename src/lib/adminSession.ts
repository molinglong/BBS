import { getPool } from '@/db';
import { ADMIN_COOKIE, hashToken } from './auth';
import crypto from 'node:crypto';

export const ADMIN_SESSION_SECONDS = 12 * 3600;
export const ADMIN_IDLE_SECONDS = 30 * 60;

function hashUa(ua: string | undefined | null): string {
  return crypto.createHash('sha256').update(ua ?? '').digest('hex');
}

export async function createAdminSession(ip: string, ua: string | undefined | null): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const pool = getPool();
  await pool.query('DELETE FROM admin_sessions WHERE expires_at < now()');
  await pool.query(
    `INSERT INTO admin_sessions (token_hash, expires_at, ip, ua_hash)
     VALUES ($1, now() + ($2 * interval '1 second'), $3, $4)`,
    [hashToken(token), ADMIN_SESSION_SECONDS, ip, hashUa(ua)]
  );
  return token;
}

export async function isAdminSession(
  token: string | undefined | null,
  ua?: string | null
): Promise<boolean> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  try {
    const pool = getPool();
    const r = await pool.query<{ ua_hash: string | null }>(
      `SELECT ua_hash FROM admin_sessions
       WHERE token_hash = $1
         AND expires_at > now()
         AND last_seen_at > now() - ($2 * interval '1 second')`,
      [hashToken(token), ADMIN_IDLE_SECONDS]
    );
    if (r.rowCount === 0) return false;
    const storedUa = r.rows[0].ua_hash;
    if (storedUa !== null && ua !== undefined) {
      const a = Buffer.from(storedUa, 'hex');
      const b = Buffer.from(hashUa(ua), 'hex');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    }
    await pool.query(
      `UPDATE admin_sessions SET last_seen_at = now()
       WHERE token_hash = $1 AND last_seen_at < now() - interval '60 seconds'`,
      [hashToken(token)]
    );
    return true;
  } catch (e) {
    console.error('[adminSession] check failed', e);
    return false;
  }
}

export async function isAdminRequest(req: {
  cookies: { get: (name: string) => { value: string } | undefined };
  headers: { get: (name: string) => string | null };
}): Promise<boolean> {
  const token = req.cookies.get(ADMIN_COOKIE)?.value;
  return isAdminSession(token, req.headers.get('user-agent') ?? '');
}

export async function destroyAdminSession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await getPool().query('DELETE FROM admin_sessions WHERE token_hash = $1', [hashToken(token)]);
}

export async function destroyAllAdminSessions(): Promise<void> {
  await getPool().query('DELETE FROM admin_sessions');
}
