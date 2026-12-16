import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { getPool } from '@/db';
import { hashToken } from './auth';

export const USER_COOKIE = 'luntan_user';
export const USER_SESSION_SECONDS = 30 * 24 * 3600;

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number
) => Promise<Buffer>;

export type SessionUser = { id: number; username: string };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 32);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const calc = await scrypt(password, salt, 32);
  const expected = Buffer.from(hash, 'hex');
  return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
}

export async function createUserSession(
  userId: number,
  meta?: { ip?: string; ua?: string }
): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const pool = getPool();
  await pool.query('DELETE FROM user_sessions WHERE expires_at < now() OR revoked');
  await pool.query(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at, ip, user_agent)
     VALUES ($1, $2, now() + ($3 * interval '1 second'), $4, $5)`,
    [hashToken(token), userId, USER_SESSION_SECONDS, meta?.ip ?? null, (meta?.ua ?? '').slice(0, 300) || null]
  );
  return token;
}

export async function getSessionUser(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  try {
    const pool = getPool();
    const r = await pool.query<{ id: string; username: string }>(
      `SELECT u.id, u.username
       FROM user_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND NOT s.revoked AND s.expires_at > now() AND NOT u.is_banned`,
      [hashToken(token)]
    );
    if (r.rowCount === 0) return null;
    await pool.query(
      `UPDATE user_sessions SET last_seen = now(), expires_at = now() + ($2 * interval '1 second')
       WHERE token_hash = $1 AND last_seen < now() - interval '1 day'`,
      [hashToken(token), USER_SESSION_SECONDS]
    );
    return { id: Number(r.rows[0].id), username: r.rows[0].username };
  } catch (e) {
    console.error('[userAuth] session check failed', e);
    return null;
  }
}

export async function userFromRequest(req: {
  cookies: { get: (name: string) => { value: string } | undefined };
}): Promise<SessionUser | null> {
  return getSessionUser(req.cookies.get(USER_COOKIE)?.value);
}

export async function destroyUserSession(token: string | undefined | null): Promise<void> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  await getPool().query('DELETE FROM user_sessions WHERE token_hash = $1', [hashToken(token)]);
}

export function isSecureRequest(headers: Headers): boolean {
  return (headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';
}
