import { getPool } from '@/db';

const g = globalThis as unknown as { __luntanBans?: { at: number; set: Set<string> } };
const TTL_MS = 15_000;

export function invalidateBanCache(): void {
  g.__luntanBans = undefined;
}

export async function isIpBanned(ip: string): Promise<boolean> {
  const now = Date.now();
  let cache = g.__luntanBans;
  if (!cache || now - cache.at >= TTL_MS) {
    try {
      const r = await getPool().query<{ ip: string }>(
        'SELECT ip FROM ip_bans WHERE expires_at IS NULL OR expires_at > now()'
      );
      cache = { at: now, set: new Set(r.rows.map((x) => x.ip)) };
      g.__luntanBans = cache;
    } catch (e) {
      console.error('[bans] load failed', e);
      return false;
    }
  }
  return cache.set.has(ip);
}
