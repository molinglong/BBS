import crypto from 'node:crypto';
import { getPool } from '@/db';

export const POW_DIFFICULTY = '0000';
export const POW_TTL_MS = 5 * 60_000;

export function createPowChallenge(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export async function verifyPow(pow: unknown): Promise<boolean> {
  if (!pow || typeof pow !== 'object') return false;
  const { challenge, nonce } = pow as { challenge?: unknown; nonce?: unknown };
  if (typeof challenge !== 'string' || !/^[a-f0-9]{32}$/.test(challenge)) return false;
  if (typeof nonce !== 'string' && typeof nonce !== 'number') return false;
  const nonceStr = String(nonce);
  if (!/^[0-9a-zA-Z]{1,24}$/.test(nonceStr)) return false;
  const r = await getPool().query(
    'DELETE FROM pow_challenges WHERE challenge = $1 AND expires_at > now() RETURNING challenge',
    [challenge]
  );
  if (r.rowCount === 0) return false;
  return sha256Hex(`${challenge}:${nonceStr}`).startsWith(POW_DIFFICULTY);
}
