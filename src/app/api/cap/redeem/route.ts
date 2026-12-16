import { NextRequest, NextResponse } from 'next/server';
import { clientIp, readJson } from '@/lib/http';
import { capScopeForIp, redeemCapChallenge } from '@/lib/cap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await readJson(req);
    if (!body || typeof body.token !== 'string' || !Array.isArray(body.solutions)) {
      return NextResponse.json({ success: false, reason: 'invalid_body' }, { status: 400 });
    }
    const scope = capScopeForIp(clientIp(req));
    const result = await redeemCapChallenge(body, scope);
    if (!result.success) {
      return NextResponse.json({ success: false, reason: result.reason }, { status: 403 });
    }
    return NextResponse.json({ success: true, token: result.token, expires: result.expires });
  } catch (e) {
    console.error('[api/cap/redeem]', e);
    return NextResponse.json({ success: false, reason: 'server_error' }, { status: 500 });
  }
}
