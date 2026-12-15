import { NextRequest } from 'next/server';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminRequest } from '@/lib/adminSession';
import { setSetting } from '@/lib/settings';
import { logAdminAudit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(403, '没有权限');
  const data = await readJson(req);
  if (!data || typeof data.readonly !== 'boolean') return fail(400, '参数错误');
  try {
    await setSetting('readonly', data.readonly ? 'true' : 'false');
    await logAdminAudit(data.readonly ? 'readonly_on' : 'readonly_off', 'setting', null, clientIp(req));
    return ok({ readonly: data.readonly });
  } catch (e) {
    console.error('[api/admin/settings PATCH]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
