import crypto from 'node:crypto';
import { generateChallenge, validateChallenge } from 'capjs-core';
import { getPool } from '@/db';

function capSecret(): string {
  const secret = process.env.CAP_SECRET;
  if (!secret || secret.length < 32) throw new Error('CAP_SECRET missing or too short');
  return secret;
}

export function capScopeForIp(ip: string): string {
  return `ip:${ip}`;
}

export async function issueCapChallenge(opts: { scope: string; noWasm?: boolean }) {
  const instrumentation = { blockAutomatedBrowsers: true, ...(opts.noWasm ? { noWasm: true } : {}) };
  if (opts.noWasm) {
    return generateChallenge(capSecret(), {
      scope: opts.scope,
      format: 2,
      protocols: ['sha256-pow', 'instrumentation'],
      instrumentation,
    });
  }
  return generateChallenge(capSecret(), { scope: opts.scope, instrumentation });
}

async function consumeNonce(sig: string, ttlMs: number): Promise<boolean> {
  const pool = getPool();
  if (Math.random() < 0.05) {
    pool.query('DELETE FROM cap_nonces WHERE expires_at < now()').catch(() => {});
    pool.query('DELETE FROM cap_tokens WHERE expires_at < now()').catch(() => {});
  }
  const r = await pool.query(
    `INSERT INTO cap_nonces (sig, expires_at)
     VALUES ($1, now() + ($2 * interval '1 millisecond'))
     ON CONFLICT (sig) DO NOTHING
     RETURNING sig`,
    [sig, Math.max(1000, Math.min(Math.floor(ttlMs), 30 * 60_000))]
  );
  return r.rowCount === 1;
}

export async function redeemCapChallenge(
  body: Record<string, unknown>,
  scope: string
): Promise<{ success: true; token: string; expires: number } | { success: false; reason: string }> {
  const result = await validateChallenge(
    capSecret(),
    body as unknown as Parameters<typeof validateChallenge>[1],
    { scope, consumeNonce }
  );
  if (!result.success) return { success: false, reason: result.reason ?? 'invalid' };
  if (!result.token || !result.tokenKey) return { success: false, reason: 'invalid_token' };
  await getPool().query(
    `INSERT INTO cap_tokens (token_key, expires_at)
     VALUES ($1, $2)
     ON CONFLICT (token_key) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
    [result.tokenKey, new Date(result.expires)]
  );
  return { success: true, token: result.token, expires: result.expires };
}

export async function verifyCapToken(token: unknown): Promise<boolean> {
  if (typeof token !== 'string') return false;
  const m = /^([0-9a-f]{8,64}):([0-9a-f]{8,128})$/.exec(token);
  if (!m) return false;
  const tokenKey = `${m[1]}:${crypto.createHash('sha256').update(m[2]).digest('hex')}`;
  const r = await getPool().query(
    'DELETE FROM cap_tokens WHERE token_key = $1 AND expires_at > now() RETURNING token_key',
    [tokenKey]
  );
  return r.rowCount === 1;
}

export function isSmokeBypass(req: Request): boolean {
  const expected = process.env.CAP_SMOKE_TOKEN;
  const got = req.headers.get('x-luntan-smoke');
  if (!expected || expected.length < 16 || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function verifyCapRequest(req: Request, token: unknown): Promise<boolean> {
  if (isSmokeBypass(req)) return true;
  return verifyCapToken(token);
}
