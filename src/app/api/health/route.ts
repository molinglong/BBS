import { getPool } from '@/db';
import { ok, fail } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await getPool().query('SELECT 1');
    return ok({ db: 'up', time: new Date().toISOString() });
  } catch (e) {
    console.error('[api/health]', e);
    return fail(503, 'database unavailable');
  }
}
