import type { NextRequest, NextResponse } from 'next/server';
import { fail, clientIp } from './http';
import { rateLimit } from './rateLimit';
import {
  PASS_COOKIE,
  createPassCookieValue,
  isPassCookie,
  verifyPostPasscode,
} from './auth';

export type PassCheck =
  | { ok: true; setCookie: string | null }
  | { ok: false; res: NextResponse };

export function ensurePass(req: NextRequest, data: Record<string, unknown> | null): PassCheck {
  if (isPassCookie(req.cookies.get(PASS_COOKIE)?.value)) return { ok: true, setCookie: null };

  const rl = rateLimit(`pass:${clientIp(req)}`, 30, 10 * 60_000);
  if (!rl.ok) {
    return { ok: false, res: fail(429, `尝试太频繁，请 ${rl.retryAfterSec} 秒后再试`) };
  }

  const passcode = data && typeof data.passcode === 'string' ? data.passcode : '';
  if (verifyPostPasscode(passcode)) return { ok: true, setCookie: createPassCookieValue() };
  return { ok: false, res: fail(403, passcode ? '发帖口令不正确' : '请输入发帖口令') };
}

export function withPassCookie<T extends NextResponse>(res: T, setCookie: string | null): T {
  if (setCookie) {
    res.cookies.set(PASS_COOKIE, setCookie, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 180 * 24 * 3600,
    });
  }
  return res;
}
