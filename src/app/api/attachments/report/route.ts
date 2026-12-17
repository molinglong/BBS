import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { ok, fail, readJson, clientIp, sameOrigin } from '@/lib/http';
import { userFromRequest } from '@/lib/userAuth';
import { dbRateLimit } from '@/lib/dbLimit';
import { isIpBanned } from '@/lib/bans';
import { notify } from '@/lib/notify';
import { validateId } from '@/lib/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REASONS = new Set(['色情低俗', '暴力血腥', '违法广告', '侵权盗图', '其他']);
const ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, '请求来源不合法');

  const user = await userFromRequest(req);
  if (!user) return fail(401, '请先登录后再举报');

  const ip = clientIp(req);
  try {
    if (await isIpBanned(ip)) return fail(403, '你已被禁止发言');
    const rlHr = await dbRateLimit(`report:hr:${user.id}`, 30, 60 * 60_000);
    if (!rlHr.ok) return fail(429, `举报太频繁，请 ${rlHr.retryAfterSec} 秒后再试`);
  } catch (e) {
    console.error('[api/attachments/report rate]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }

  const data = await readJson(req);
  if (!data) return fail(400, '请求格式错误');

  const attachmentId = validateId(data.attachmentId);
  if (!attachmentId) return fail(404, '图片不存在或已删除');

  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (!REASONS.has(reason)) return fail(400, '请选择举报原因');

  let detail = '';
  if (typeof data.detail === 'string') {
    detail = data.detail.replace(ZERO_WIDTH, '').replace(/\r\n?/g, '\n').trim();
    if ([...detail].length > 200) return fail(400, '补充说明最多 200 个字');
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(detail)) {
      return fail(400, '补充说明包含非法字符');
    }
  }
  if (reason === '其他' && !detail) return fail(400, '请填写举报说明');
  const storedReason = detail ? `${reason}：${detail}` : reason;

  const pool = getPool();
  try {
    const a = await pool.query<{
      id: string;
      user_id: string;
      owner_type: string | null;
      owner_id: string | null;
    }>('SELECT id, user_id, owner_type, owner_id FROM attachments WHERE id = $1 AND NOT is_deleted', [
      attachmentId,
    ]);
    if (a.rowCount === 0) return fail(404, '图片不存在或已删除');
    const row = a.rows[0];
    if (Number(row.user_id) === user.id) return fail(400, '不能举报自己上传的图片');

    const ins = await pool.query(
      `INSERT INTO attachment_reports (attachment_id, reporter_user_id, reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (attachment_id, reporter_user_id) DO NOTHING
       RETURNING id`,
      [attachmentId, user.id, storedReason]
    );
    if (ins.rowCount === 0) return ok({ reported: true, duplicate: true });

    // 同一张图首次被举报才推送 webhook，避免多人群举报刷屏
    const cnt = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM attachment_reports WHERE attachment_id = $1',
      [attachmentId]
    );
    if (cnt.rows[0].n === 1) {
      const where =
        row.owner_type && row.owner_id
          ? `${row.owner_type === 'topic' ? '帖子' : '回复'} #${row.owner_id}`
          : '未绑定';
      void notify(
        `[luntan] 图片被举报：附件 #${attachmentId}（${reason}），位置 ${where}，举报人 ${user.username}`
      );
    }
    return ok({ reported: true, duplicate: false }, 201);
  } catch (e) {
    console.error('[api/attachments/report]', e);
    return fail(500, '服务器出错了，请稍后再试');
  }
}
