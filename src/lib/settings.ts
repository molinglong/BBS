import { getPool } from '@/db';

const g = globalThis as unknown as { __luntanSettings?: Map<string, { value: string; at: number }> };
const TTL_MS = 5_000;

export async function getSetting(key: string, fallback: string): Promise<string> {
  const cache = (g.__luntanSettings ??= new Map());
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  try {
    const r = await getPool().query<{ value: string }>('SELECT value FROM site_settings WHERE key = $1', [key]);
    const value = r.rowCount ? r.rows[0].value : fallback;
    cache.set(key, { value, at: now });
    return value;
  } catch (e) {
    console.error('[settings] read failed', key, e);
    return fallback;
  }
}

export async function setSetting(key: string, value: string): Promise<void> {
  await getPool().query(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, value]
  );
  g.__luntanSettings?.delete(key);
}

export async function isReadOnly(): Promise<boolean> {
  if (process.env.FORUM_READONLY === '1') return true;
  return (await getSetting('readonly', 'false')) === 'true';
}
