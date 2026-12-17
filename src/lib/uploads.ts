import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { getPool } from '@/db';
import { MAX_ATTACHMENTS, MAX_IMAGE_BYTES } from '@/lib/attachmentTypes';
import type { AttachmentView } from '@/lib/attachmentTypes';

export { MAX_ATTACHMENTS, MAX_IMAGE_BYTES };

export const UNBOUND_TTL_HOURS = 24;

export const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(process.cwd(), 'uploads');

export type AttachmentKind = 'topic' | 'reply';

const KEY_RE = /^\d{6}\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/;

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** 按文件魔数识别图片类型，不信任客户端扩展名/Content-Type */
export function sniffImage(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buf.length >= 6) {
    const sig = buf.subarray(0, 6).toString('latin1');
    if (sig === 'GIF87a' || sig === 'GIF89a') return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function attachmentUrl(key: string): string {
  return `/f/${key}`;
}

/** 落盘：uploads/YYYYMM/<32位随机hex>.<ext>，文件不存在则新建 */
export async function saveImageFile(buf: Buffer, ext: string): Promise<string> {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `${ym}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const full = path.join(UPLOAD_DIR, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buf, { flag: 'wx' });
  return key;
}

export async function readImageFile(
  key: string
): Promise<{ buf: Buffer; mime: string } | null> {
  if (!KEY_RE.test(key)) return null;
  const ext = key.slice(key.lastIndexOf('.') + 1);
  const mime = MIME_BY_EXT[ext];
  if (!mime) return null;
  try {
    const buf = await fs.readFile(path.join(UPLOAD_DIR, key));
    return { buf, mime };
  } catch {
    return null;
  }
}

export async function deleteImageFile(key: string): Promise<void> {
  if (!KEY_RE.test(key)) return;
  try {
    await fs.unlink(path.join(UPLOAD_DIR, key));
  } catch {
    /* 文件已不存在时忽略 */
  }
}

export type ParsedIds = { ok: true; ids: number[] } | { ok: false; error: string };

export function parseAttachmentIds(input: unknown): ParsedIds {
  if (input === undefined || input === null) return { ok: true, ids: [] };
  if (!Array.isArray(input)) return { ok: false, error: '附件参数错误' };
  if (input.length > MAX_ATTACHMENTS) return { ok: false, error: `最多上传 ${MAX_ATTACHMENTS} 张图片` };
  const ids: number[] = [];
  for (const v of input) {
    const n =
      typeof v === 'number'
        ? v
        : typeof v === 'string' && /^[1-9]\d{0,15}$/.test(v)
          ? Number(v)
          : NaN;
    if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, error: '附件参数错误' };
    if (!ids.includes(n)) ids.push(n);
  }
  return { ok: true, ids };
}

/** 新建帖子/回复时，把本人未绑定的预上传附件绑定到新内容上（须在事务内调用） */
export async function bindNewAttachments(
  client: PoolClient,
  opts: { userId: number; ownerType: AttachmentKind; ownerId: number; ids: number[] }
): Promise<string | null> {
  if (opts.ids.length === 0) return null;
  const r = await client.query<{ id: string }>(
    `SELECT id FROM attachments
     WHERE id = ANY($1::bigint[])
       AND user_id = $2
       AND owner_id IS NULL
       AND NOT is_deleted
       AND created_at > now() - ($3 * interval '1 hour')
     FOR UPDATE`,
    [opts.ids, opts.userId, UNBOUND_TTL_HOURS]
  );
  if (r.rowCount !== opts.ids.length) return '图片附件无效或已过期，请重新上传';
  await client.query(
    'UPDATE attachments SET owner_type = $1, owner_id = $2 WHERE id = ANY($3::bigint[])',
    [opts.ownerType, opts.ownerId, opts.ids]
  );
  return null;
}

/**
 * 编辑时对账附件：ids 为编辑后希望保留的完整列表（已有 + 新上传的）。
 * 新绑定的 id 须是本人未绑定的预上传附件；不在列表里的旧附件删除记录并在提交后删文件。
 * 须在事务内调用，removedKeys 交给调用方在 COMMIT 后清理文件。
 */
export async function reconcileAttachments(
  client: PoolClient,
  opts: { userId: number | null; ownerType: AttachmentKind; ownerId: number; ids: number[] }
): Promise<{ error: string | null; removedKeys: string[] }> {
  const cur = await client.query<{ id: string; storage_key: string }>(
    `SELECT id, storage_key FROM attachments
     WHERE owner_type = $1 AND owner_id = $2 AND NOT is_deleted
     FOR UPDATE`,
    [opts.ownerType, opts.ownerId]
  );
  const currentIds = new Set(cur.rows.map((r) => Number(r.id)));
  const keepIds = new Set(opts.ids);
  const toRemove = cur.rows.filter((r) => !keepIds.has(Number(r.id)));
  const toAdd = opts.ids.filter((id) => !currentIds.has(id));

  if (toAdd.length > 0) {
    if (opts.userId === null) return { error: '登录后才能添加图片', removedKeys: [] };
    const r = await client.query<{ id: string }>(
      `SELECT id FROM attachments
       WHERE id = ANY($1::bigint[])
         AND user_id = $2
         AND owner_id IS NULL
         AND NOT is_deleted
         AND created_at > now() - ($3 * interval '1 hour')
       FOR UPDATE`,
      [toAdd, opts.userId, UNBOUND_TTL_HOURS]
    );
    if (r.rowCount !== toAdd.length) return { error: '图片附件无效或已过期，请重新上传', removedKeys: [] };
    await client.query(
      'UPDATE attachments SET owner_type = $1, owner_id = $2 WHERE id = ANY($3::bigint[])',
      [opts.ownerType, opts.ownerId, toAdd]
    );
  }

  if (toRemove.length > 0) {
    await client.query('DELETE FROM attachments WHERE id = ANY($1::bigint[])', [
      toRemove.map((r) => Number(r.id)),
    ]);
  }

  return { error: null, removedKeys: toRemove.map((r) => r.storage_key) };
}

export type AttachmentRow = {
  id: string;
  owner_type: 'topic' | 'reply';
  owner_id: string;
  storage_key: string;
  mime: string;
  size_bytes: string;
};

/** 批量拉取某帖子主楼 + 一组回复的附件，按 owner 分组，保持 id 升序 */
export async function getAttachmentMap(
  topicId: number,
  replyIds: number[]
): Promise<Map<string, AttachmentView[]>> {
  const res = await getPool().query<AttachmentRow>(
    `SELECT id, owner_type, owner_id, storage_key, mime, size_bytes
     FROM attachments
     WHERE NOT is_deleted
       AND ((owner_type = 'topic' AND owner_id = $1)
         OR (owner_type = 'reply' AND owner_id = ANY($2::bigint[])))
     ORDER BY id ASC`,
    [topicId, replyIds]
  );
  const map = new Map<string, AttachmentView[]>();
  for (const row of res.rows) {
    const k = `${row.owner_type}:${row.owner_id}`;
    const list = map.get(k) ?? [];
    list.push({
      id: Number(row.id),
      url: attachmentUrl(row.storage_key),
      mime: row.mime,
      size: Number(row.size_bytes),
    });
    map.set(k, list);
  }
  return map;
}

/** 清理超过 24 小时仍未绑定到帖子/回复的孤儿附件（记录 + 文件） */
export async function sweepUnboundAttachments(): Promise<void> {
  const r = await getPool().query<{ storage_key: string }>(
    `DELETE FROM attachments
     WHERE owner_id IS NULL AND created_at < now() - ($1 * interval '1 hour')
     RETURNING storage_key`,
    [UNBOUND_TTL_HOURS]
  );
  await Promise.all(r.rows.map((row) => deleteImageFile(row.storage_key)));
}
