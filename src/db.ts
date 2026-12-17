import { Pool, type QueryResultRow } from 'pg';
import { checkAdminEnv } from '@/lib/securityBoot';

const globalForDb = globalThis as unknown as { __luntanPool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.__luntanPool) {
    checkAdminEnv();
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    const pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    pool.on('error', (err) => {
      console.error('[db] idle client error:', err.message);
    });
    globalForDb.__luntanPool = pool;
  }
  return globalForDb.__luntanPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
  return getPool().query<T>(text, params);
}
