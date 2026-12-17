import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, clientIp, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { dbRateLimit } from '@/lib/dbLimit';
import { isIpBanned } from '@/lib/bans';
import { isReadOnly } from '@/lib/settings';
import {
  MAX_IMAGE_BYTES,
  attachmentUrl,
  saveImageFile,
  sniffImage,
  sweepUnboundAttachments,
} from '@/lib/uploads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LimitedBody = { ok: true; buf: Buffer } | { ok: false; tooLarge: boolean };

async function readBodyLimited(req: NextRequest, max: number): Promise<LimitedBody> {
  const cl = req.headers.get('content-length');
  if (cl && Number(cl) > max) return { ok: false, tooLarge: true };
  const stream = req.body;
  if (!stream) return { ok: true, buf: Buffer.alloc(0) };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > max) {
        try {
          await reader.cancel();
        } catch {}
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  return { ok: true, buf: Buffer.concat(chunks, total) };
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录后再上传图片');

  const ip = clientIp(req);
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    if (await isReadOnly()) return fail(403, '站点维护中，暂时关闭上传');
    const rlMin = await dbRateLimit(`upload:min:${user.id}`, 10, 60_000);
    if (!rlMin.ok) return fail(429, `上传太频繁，请 ${rlMin.retryAfterSec} 秒后再试`);
    const rlHr = await dbRateLimit(`upload:hr:${user.id}`, 60, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `上传太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
    const rlDay = await dbRateLimit(`upload:day:${user.id}`, 200, 24 * 60 * 60_000);
    if (!rlDay.ok) return fail(429, '今日上传数量已达上限，请明天再试');
  } catch (e) {
    console.error('[api/uploads POST rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const body = await readBodyLimited(req, MAX_IMAGE_BYTES);
  if (!body.ok) {
    if (body.tooLarge) return fail(413, `单张图片不能超过 ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)}MB`);
    return fail(400, '请求格式错误');
  }
  if (body.buf.length < 12) return fail(400, '图片内容无效');

  const sniffed = sniffImage(body.buf);
  if (!sniffed) return fail(400, '仅支持 JPG / PNG / GIF / WebP 图片');

  try {
    const key = await saveImageFile(body.buf, sniffed.ext);
    const r = await getPool().query<{ id: string }>(
      `INSERT INTO attachments (owner_type, owner_id, user_id, kind, storage_key, mime, size_bytes)
       VALUES (NULL, NULL, $1, 'image', $2, $3, $4)
       RETURNING id`,
      [user.id, key, sniffed.mime, body.buf.length]
    );
    void sweepUnboundAttachments().catch((e) => console.error('[api/uploads sweep]', e));
    return ok(
      {
        id: Number(r.rows[0].id),
        url: attachmentUrl(key),
        mime: sniffed.mime,
        size: body.buf.length,
      },
      201
    );
  } catch (e) {
    console.error('[api/uploads POST]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
