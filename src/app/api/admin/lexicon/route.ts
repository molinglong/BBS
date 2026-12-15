import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { ADMIN_COOKIE, isAdminCookie } from '@/lib/auth';
import { logAdminAudit } from '@/lib/audit';
import { normalizeForMatch, invalidateLexiconCache } from '@/lib/lexicon';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function requireAdmin(req: NextRequest): boolean {
  return isAdminCookie(req.cookies.get(ADMIN_COOKIE)?.value);
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!requireAdmin(req)) return fail(403, '没有权限');
  const data = await readJson(req);
  const raw = data && typeof data.word === 'string' ? data.word.trim() : '';
  const word = normalizeForMatch(raw);
  if (!word || [...word].length > 100) return fail(400, '请输入有效的词（1-100 字）');
  try {
    await getPool().query('INSERT INTO sensitive_custom_words (word) VALUES ($1) ON CONFLICT DO NOTHING', [word]);
    invalidateLexiconCache();
    await logAdminAudit('lexicon_add', 'lexicon', null, clientIp(req));
    return ok({ word });
  } catch (e) {
    console.error('[api/admin/lexicon POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!requireAdmin(req)) return fail(403, '没有权限');
  const data = await readJson(req);
  const word = data && typeof data.word === 'string' ? data.word.trim() : '';
  if (!word) return fail(400, '缺少 word');
  try {
    await getPool().query('DELETE FROM sensitive_custom_words WHERE word = $1', [word]);
    invalidateLexiconCache();
    await logAdminAudit('lexicon_remove', 'lexicon', null, clientIp(req));
    return ok();
  } catch (e) {
    console.error('[api/admin/lexicon DELETE]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}

export async function PATCH(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!requireAdmin(req)) return fail(403, '没有权限');
  const data = await readJson(req);
  const sourceId = data && typeof data.sourceId === 'string' ? data.sourceId : '';
  const enabled = data && typeof data.enabled === 'boolean' ? data.enabled : null;
  if (!sourceId || enabled === null) return fail(400, '参数错误');
  try {
    const r = await getPool().query('UPDATE sensitive_sources SET enabled = $2 WHERE id = $1', [sourceId, enabled]);
    if (r.rowCount === 0) return fail(404, '词库来源不存在');
    invalidateLexiconCache();
    await logAdminAudit(enabled ? 'lexicon_source_on' : 'lexicon_source_off', 'lexicon', null, clientIp(req));
    return ok();
  } catch (e) {
    console.error('[api/admin/lexicon PATCH]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
