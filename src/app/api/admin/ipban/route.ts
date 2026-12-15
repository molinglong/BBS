import { NextRequest } from 'next/server';
import net from 'node:net';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminRequest } from '@/lib/adminSession';
import { invalidateBanCache } from '@/lib/bans';
import { logAdminAudit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(403, '没有权限');
  const data = await readJson(req);
  const ip = data && typeof data.ip === 'string' ? data.ip.trim() : '';
  if (!ip || net.isIP(ip) === 0) return fail(400, 'IP 格式不正确');
  const reason = data && typeof data.reason === 'string' ? data.reason.trim().slice(0, 100) : '';
  let hours: number | null = null;
  if (data && data.hours !== undefined && data.hours !== null && data.hours !== '') {
    hours = Number(data.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 8760) return fail(400, '时长需在 1-8760 小时之间');
  }
  try {
    if (hours) {
      await getPool().query(
        `INSERT INTO ip_bans (ip, reason, expires_at) VALUES ($1, $2, now() + ($3 * interval '1 hour'))
         ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at, created_at = now()`,
        [ip, reason, hours]
      );
    } else {
      await getPool().query(
        `INSERT INTO ip_bans (ip, reason, expires_at) VALUES ($1, $2, NULL)
         ON CONFLICT (ip) DO UPDATE SET reason = EXCLUDED.reason, expires_at = NULL, created_at = now()`,
        [ip, reason]
      );
    }
    invalidateBanCache();
    await logAdminAudit('ipban_add', 'ip', null, clientIp(req), `${ip}${hours ? ` ${hours}h` : ''}${reason ? ` ${reason}` : ''}`);
    return ok({ ip });
  } catch (e) {
    console.error('[api/admin/ipban POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(403, '没有权限');
  const data = await readJson(req);
  const ip = data && typeof data.ip === 'string' ? data.ip.trim() : '';
  if (!ip) return fail(400, '缺少 ip');
  try {
    await getPool().query('DELETE FROM ip_bans WHERE ip = $1', [ip]);
    invalidateBanCache();
    await logAdminAudit('ipban_remove', 'ip', null, clientIp(req), ip);
    return ok();
  } catch (e) {
    console.error('[api/admin/ipban DELETE]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
