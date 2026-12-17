import { NextRequest, NextResponse } from 'next/server';
import { fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { dbRateLimit, peekRateLimit, deleteRateLimit } from '@/lib/dbLimit';
import { verifyCapRequest } from '@/lib/cap';
import { logAdminAudit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { ADMIN_COOKIE, verifyAdminPassword } from '@/lib/auth';
import { ADMIN_SESSION_SECONDS, createAdminSession } from '@/lib/adminSession';
import { getAdminTotpSecret } from '@/lib/securityBoot';
import { verifyTotp } from '@/lib/totp';
import { getPool } from '@/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Per-IP: 5 failures / 10 min then hard-locked for the window.
const MAX_FAILS = 5;
// Cross-IP: after 10 failures the whole login endpoint requires Cap.
const GLOBAL_FAILS_BEFORE_CAP = 10;
// Cross-IP hard ceiling: even Cap solvers are cut off at 40 failures / 10 min.
const GLOBAL_MAX_FAILS = 40;
const FAIL_WINDOW_MS = 10 * 60_000;
const GLOBAL_KEY = 'adminfail:global';

function detailOf(reason: string, req: NextRequest): string {
  const ua = (req.headers.get('user-agent') ?? '').replace(/[\x00-\x1f]/g, ' ').slice(0, 120);
  return ua ? `${reason} | ${ua}` : reason;
}

async function recordFailure(
  failKey: string,
  reason: string,
  ip: string,
  req: NextRequest
): Promise<void> {
  const r = await dbRateLimit(failKey, MAX_FAILS, FAIL_WINDOW_MS);
  const g = await dbRateLimit(GLOBAL_KEY, GLOBAL_MAX_FAILS, FAIL_WINDOW_MS);
  if (r.count === MAX_FAILS) {
    void notify(`[luntan] 管理后台连续 ${MAX_FAILS} 次验证失败，已锁定 10 分钟（IP ${ip}）`);
  }
  if (g.count === GLOBAL_FAILS_BEFORE_CAP) {
    void notify(`[luntan] 管理后台近 10 分钟累计 ${GLOBAL_FAILS_BEFORE_CAP} 次验证失败（跨 IP），后续尝试需人机验证`);
  }
  await logAdminAudit('login_fail', 'admin', null, ip, detailOf(reason, req));
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const ip = clientIp(req);
  const failKey = `adminfail:${ip}`;
  try {
    const state = await peekRateLimit(failKey);
    if (state && state.resetAt.getTime() > Date.now() && state.count >= MAX_FAILS) {
      const sec = Math.max(1, Math.ceil((state.resetAt.getTime() - Date.now()) / 1000));
      return fail(429, `尝试过于频繁，请 ${sec} 秒后再试`);
    }

    const data = await readJson(req);

    const globalState = await peekRateLimit(GLOBAL_KEY);
    const globalActive = !!globalState && globalState.resetAt.getTime() > Date.now();
    if (globalActive && globalState.count >= GLOBAL_MAX_FAILS) {
      const sec = Math.max(1, Math.ceil((globalState.resetAt.getTime() - Date.now()) / 1000));
      return fail(429, `尝试过于频繁，请 ${sec} 秒后再试`);
    }
    if (globalActive && globalState.count >= GLOBAL_FAILS_BEFORE_CAP) {
      let capOk = false;
      try {
        capOk = await verifyCapRequest(req, data?.capToken);
      } catch (e) {
        console.error('[api/admin/login cap]', e);
        return fail(500, '服务器出错了，请稍后再试');
      }
      if (!capOk) {
        return NextResponse.json(
          { ok: false, error: '操作过于频繁，请完成人机验证', needCap: true },
          { status: 403 }
        );
      }
    }

    const password = data && typeof data.password === 'string' ? data.password : '';
    if (!verifyAdminPassword(password)) {
      await recordFailure(failKey, 'bad_password', ip, req);
      return fail(401, '口令不正确');
    }

    const totp = getAdminTotpSecret();
    if (totp.configured) {
      if (!totp.secret) {
        console.error('[api/admin/login] ADMIN_TOTP_SECRET invalid');
        return fail(500, '管理后台二次验证配置有误，请联系管理员');
      }
      const code = data && typeof data.code === 'string' ? data.code : '';
      if (!code.trim()) {
        return NextResponse.json(
          { ok: false, error: '请输入动态验证码', needTotp: true },
          { status: 401 }
        );
      }
      const v = verifyTotp(totp.secret, code);
      if (!v.ok) {
        await recordFailure(failKey, 'bad_totp', ip, req);
        return NextResponse.json(
          { ok: false, error: '动态验证码不正确', needTotp: true },
          { status: 401 }
        );
      }
      const ins = await getPool().query(
        `INSERT INTO admin_totp_used (step) VALUES ($1) ON CONFLICT (step) DO NOTHING RETURNING step`,
        [v.step]
      );
      if (ins.rowCount === 0) {
        await recordFailure(failKey, 'totp_replay', ip, req);
        return NextResponse.json(
          { ok: false, error: '该验证码已使用，请等待下一个验证码', needTotp: true },
          { status: 401 }
        );
      }
      void getPool()
        .query("DELETE FROM admin_totp_used WHERE used_at < now() - interval '1 day'")
        .catch(() => {});
    }

    // Keep the cross-IP global counter (only the per-IP one resets on success),
    // so a single legit login cannot wipe out an attacker's accumulated failures.
    await deleteRateLimit(failKey);
    await logAdminAudit('login', 'admin', null, ip);

    const token = await createAdminSession(ip, req.headers.get('user-agent') ?? '');
    const secure = (req.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';
    const res = NextResponse.json({ ok: true });
    res.cookies.set(ADMIN_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: ADMIN_SESSION_SECONDS,
    });
    return res;
  } catch (e) {
    console.error('[api/admin/login]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
