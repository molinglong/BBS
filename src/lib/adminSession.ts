import { getPool } from '@/db';
import { ADMIN_COOKIE, hashToken } from './auth';

export const ADMIN_SESSION_SECONDS = 12 * 3600;

export async function createAdminSession(ip: string): Promise<string> {
  const token = (await import('node:crypto')).randomBytes(32).toString('hex');
  const pool = getPool();
  await pool.query('DELETE FROM admin_sessions WHERE expires_at < now()');
  await pool.query(
    `INSERT INTO admin_sessions (token_hash, expires_at, ip)
     VALUES ($1, now() + ($2 * interval '1 second'), $3)`,
    [hashToken(token), ADMIN_SESSION_SECONDS, ip]
  );
  return token;
}

export async function isAdminSession(token: string | undefined | null): Promise<boolean> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  try {
    const r = await getPool().query(
      'SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > now()',
      [hashToken(token)]
    );
    return (r.rowCount ?? 0) > 0;
  } catch (e) {
    console.error('[adminSession] check failed', e);
    return false;
  }
}

export async function isAdminRequest(req: { cookies: { get: (name: string) => { value: string } | undefined } }): Promise<boolean> {
  const token = req.cookies.get(ADMIN_COOKIE)?.value;
  return isAdminSession(token);
}

export async function destroyAdminSession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await getPool().query('DELETE FROM admin_sessions WHERE token_hash = $1', [hashToken(token)]);
}

export async function destroyAllAdminSessions(): Promise<void> {
  await getPool().query('DELETE FROM admin_sessions');
}
