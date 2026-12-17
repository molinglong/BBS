import crypto from 'node:crypto';
import { getPool } from '@/db';
import { hashToken } from './auth';

export const USER_COOKIE = 'luntan_user';
export const USER_SESSION_SECONDS = 30 * 24 * 3600;
export const USER_SESSION_MAX_SECONDS = 90 * 24 * 3600;

// Current password hashing parameters (scrypt). Stored hash format:
//   new: scrypt$<N>$<r>$<p>$<saltHex>$<hashHex>
//   old: scrypt$<saltHex>$<hashHex>   (implicit N=16384, r=8, p=1)
export const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1 } as const;
const SCRYPT_KEYLEN = 32;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const SCRYPT_CONCURRENCY = 4;
const LEGACY_PARAMS = { N: 16384, r: 8, p: 1 } as const;

// Global in-flight limit so a burst of logins cannot exhaust the 2G VPS memory
// (each N=32768 hash needs ~32MB).
let scryptActive = 0;
const scryptWaiters: Array<() => void> = [];

function runScrypt(
  password: string,
  salt: string,
  keylen: number,
  params: { N: number; r: number; p: number }
): Promise<Buffer> {
  const work = () =>
    new Promise<Buffer>((resolve, reject) => {
      try {
        const maxmem = Math.max(SCRYPT_MAXMEM, 256 * params.N * params.r);
        crypto.scrypt(
          password,
          salt,
          keylen,
          { N: params.N, r: params.r, p: params.p, maxmem },
          (err, key) => (err ? reject(err) : resolve(key))
        );
      } catch (err) {
        reject(err);
      }
    });
  if (scryptActive >= SCRYPT_CONCURRENCY) {
    return new Promise<Buffer>((resolve, reject) => {
      scryptWaiters.push(() => {
        scryptActive++;
        work().then(resolve, reject).finally(() => {
          scryptActive--;
          const next = scryptWaiters.shift();
          if (next) next();
        });
      });
    });
  }
  scryptActive++;
  return work().finally(() => {
    scryptActive--;
    const next = scryptWaiters.shift();
    if (next) next();
  });
}

export type SessionUser = { id: number; username: string };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await runScrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  const { N, r, p } = SCRYPT_PARAMS;
  return `scrypt$${N}$${r}$${p}$${salt}$${hash.toString('hex')}`;
}

type ParsedHash = { N: number; r: number; p: number; salt: string; hashHex: string };

function parseStored(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts[0] !== 'scrypt') return null;
  if (parts.length === 3) {
    if (!parts[1] || !parts[2]) return null;
    return { ...LEGACY_PARAMS, salt: parts[1], hashHex: parts[2] };
  }
  if (parts.length === 6) {
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const hashHex = parts[5];
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
    if (N < 16384 || N > 131072 || (N & (N - 1)) !== 0) return null;
    if (r < 1 || r > 32 || p < 1 || p > 16) return null;
    if (!salt || !hashHex || hashHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hashHex)) return null;
    return { N, r, p, salt, hashHex };
  }
  return null;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStored(stored);
  if (!parsed) return false;
  try {
    const expected = Buffer.from(parsed.hashHex, 'hex');
    if (expected.length === 0) return false;
    const calc = await runScrypt(password, parsed.salt, expected.length, parsed);
    return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
  } catch (e) {
    console.error('[userAuth] verifyPassword failed', e);
    return false;
  }
}

export function needsRehash(stored: string): boolean {
  const parsed = parseStored(stored);
  if (!parsed) return true;
  return (
    parsed.N !== SCRYPT_PARAMS.N || parsed.r !== SCRYPT_PARAMS.r || parsed.p !== SCRYPT_PARAMS.p
  );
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
       WHERE s.token_hash = $1 AND NOT s.revoked AND s.expires_at > now() AND NOT u.is_banned
         AND s.created_at > now() - ($2 * interval '1 second')`,
      [hashToken(token), USER_SESSION_MAX_SECONDS]
    );
    if (r.rowCount === 0) return null;
    await pool.query(
      `UPDATE user_sessions SET last_seen = now(),
         expires_at = LEAST(now() + ($2 * interval '1 second'), created_at + ($3 * interval '1 second'))
       WHERE token_hash = $1 AND last_seen < now() - interval '1 day'`,
      [hashToken(token), USER_SESSION_SECONDS, USER_SESSION_MAX_SECONDS]
    );
    return { id: Number(r.rows[0].id), username: r.rows[0].username };
  } catch (e) {
    console.error('[userAuth] session check failed', e);
    return null;
  }
}

// A banned user's session is revoked, so getSessionUser() returns null and the
// request would otherwise silently fall back to guest posting. This checks
// whether the cookie belongs to any session of a banned account (revoked or not).
export async function isBannedSession(token: string | undefined | null): Promise<boolean> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  try {
    const r = await getPool().query(
      `SELECT 1 FROM user_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND u.is_banned`,
      [hashToken(token)]
    );
    return (r.rowCount ?? 0) > 0;
  } catch (e) {
    console.error('[userAuth] banned session check failed', e);
    return false;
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
