import { NextResponse } from 'next/server';
import { getPool } from '@/db';
import { createPowChallenge, POW_DIFFICULTY, POW_TTL_MS } from '@/lib/pow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const pool = getPool();
    if (Math.random() < 0.1) {
      pool.query('DELETE FROM pow_challenges WHERE expires_at < now()').catch(() => {});
    }
    const challenge = createPowChallenge();
    await pool.query(
      `INSERT INTO pow_challenges (challenge, expires_at) VALUES ($1, now() + ($2 * interval '1 millisecond'))`,
      [challenge, POW_TTL_MS]
    );
    const res = NextResponse.json({ ok: true, challenge, difficulty: POW_DIFFICULTY });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (e) {
    console.error('[api/challenge]', e);
    return NextResponse.json({ ok: false, error: '服务器出错了' }, { status: 500 });
  }
}
