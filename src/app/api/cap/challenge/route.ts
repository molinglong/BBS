import { NextRequest, NextResponse } from 'next/server';
import { clientIp } from '@/lib/http';
import { capScopeForIp, issueCapChallenge } from '@/lib/cap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const noWasm = req.nextUrl.searchParams.get('wasm') === '0';
    const scope = capScopeForIp(clientIp(req));
    const challenge = await issueCapChallenge({ scope, noWasm });
    return NextResponse.json(challenge, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[api/cap/challenge]', e);
    return NextResponse.json(
      { error: '服务器出错了' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
