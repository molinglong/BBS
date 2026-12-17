import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { isAdminRequest } from '@/lib/adminSession';
import { logAdminAudit } from '@/lib/audit';
import { validateId } from '@/lib/validate';
import { deleteImageFile } from '@/lib/uploads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');
  if (!(await isAdminRequest(req))) return fail(401, '请先登录管理后台');

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const attachmentId = validateId(data.attachmentId);
  if (!attachmentId) return fail(400, '图片不存在');
  const action = typeof data.action === 'string' ? data.action : '';
  const ip = clientIp(req);
  const pool = getPool();

  try {
    if (action === 'delete_image') {
      const r = await pool.query<{ storage_key: string }>(
        'DELETE FROM attachments WHERE id = $1 RETURNING storage_key',
        [attachmentId]
      );
      if (r.rowCount === 0) {
        await pool.query('DELETE FROM attachment_reports WHERE attachment_id = $1', [attachmentId]);
        return fail(404, '图片不存在或已删除');
      }
      await deleteImageFile(r.rows[0].storage_key);
      await logAdminAudit('attachment_delete', 'attachment', attachmentId, ip, 'report');
      return ok();
    }

    if (action === 'dismiss') {
      const r = await pool.query('DELETE FROM attachment_reports WHERE attachment_id = $1', [attachmentId]);
      if (r.rowCount === 0) return fail(404, '举报记录不存在');
      await logAdminAudit('report_dismiss', 'attachment', attachmentId, ip);
      return ok();
    }

    return fail(400, '未知操作');
  } catch (e) {
    console.error('[api/admin/reports]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
