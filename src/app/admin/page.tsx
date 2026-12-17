import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import { getPool } from '@/db';
import { ADMIN_COOKIE } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSession';
import { getSetting } from '@/lib/settings';
import { formatTime } from '@/lib/format';
import AdminLogin from '@/components/AdminLogin';
import AdminTopicActions from '@/components/AdminTopicActions';
import AdminPendingActions from '@/components/AdminPendingActions';
import AdminLexicon from '@/components/AdminLexicon';
import AdminReadonlyToggle from '@/components/AdminReadonlyToggle';
import AdminBans, { type BanItem } from '@/components/AdminBans';
import AdminIpActions from '@/components/AdminIpActions';
import LogoutButton from '@/components/LogoutButton';
import LogoutAllButton from '@/components/LogoutAllButton';
import AdminUsers, { type AdminUserItem } from '@/components/AdminUsers';
import AdminReportActions from '@/components/AdminReportActions';
import { attachmentUrl } from '@/lib/uploads';
import AuthorAvatar from '@/components/AuthorAvatar';
import { IconBan, IconClock, IconGear, IconShield } from '@/components/icons';

export const dynamic = 'force-dynamic';

type AdminTopic = {
  id: string;
  title: string;
  author_name: string;
  user_id: string | null;
  author_ip: string | null;
  is_pinned: boolean;
  is_locked: boolean;
  is_deleted: boolean;
  created_at: Date;
  reply_count: number;
  view_count: number;
  category_name: string;
};

type AuditRow = {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  ip: string | null;
  detail: string | null;
  created_at: Date;
};

type PendingTopic = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  user_id: string | null;
  author_ip: string | null;
  created_at: Date;
  category_name: string;
};

type PendingReply = {
  id: string;
  topic_id: string;
  topic_title: string;
  body: string;
  author_name: string;
  user_id: string | null;
  author_ip: string | null;
  created_at: Date;
};

type SourceRow = { id: string; label: string; enabled: boolean; word_count: number };

type BanRow = { ip: string; reason: string; created_at: Date; expires_at: Date | null };

type UserRow = {
  id: string;
  username: string;
  is_banned: boolean;
  created_at: Date;
  topic_count: number;
  reply_count: number;
};

type ReportRow = {
  attachment_id: string;
  storage_key: string;
  uploader_id: string;
  uploader_name: string;
  owner_type: string | null;
  owner_id: string | null;
  reply_topic_id: string | null;
  report_count: number;
  reasons: string;
  reporters: string;
  last_reported_at: Date;
  uploaded_at: Date;
};

export default async function AdminPage() {
  const cookieStore = await cookies();
  const hdr = await headers();
  if (!(await isAdminSession(cookieStore.get(ADMIN_COOKIE)?.value, hdr.get('user-agent') ?? ''))) {
    return (
      <>
        <div className="page-head">
          <h1 className="page-title">管理后台</h1>
        </div>
        <AdminLogin />
      </>
    );
  }

  const pool = getPool();
  const [res, auditRes, pendingTopics, pendingReplies, sources, customWords, bans, readOnlyRaw, usersRes, reportsRes] = await Promise.all([
    pool.query<AdminTopic>(
      `SELECT t.id, t.title, t.author_name, t.user_id, t.author_ip, t.is_pinned, t.is_locked, t.is_deleted,
              t.created_at, t.reply_count, t.view_count, c.name AS category_name
       FROM topics t JOIN categories c ON c.id = t.category_id
       ORDER BY t.created_at DESC
       LIMIT 200`
    ),
    pool.query<AuditRow>(
      `SELECT id, action, target_type, target_id, ip, detail, created_at
       FROM admin_audit
       ORDER BY id DESC
       LIMIT 50`
    ),
    pool.query<PendingTopic>(
      `SELECT t.id, t.title, t.body, t.author_name, t.user_id, t.author_ip, t.created_at, c.name AS category_name
       FROM topics t JOIN categories c ON c.id = t.category_id
       WHERE t.is_pending AND NOT t.is_deleted
       ORDER BY t.created_at DESC
       LIMIT 100`
    ),
    pool.query<PendingReply>(
      `SELECT r.id, r.topic_id, t.title AS topic_title, r.body, r.author_name, r.user_id, r.author_ip, r.created_at
       FROM replies r JOIN topics t ON t.id = r.topic_id
       WHERE r.is_pending AND NOT r.is_deleted
       ORDER BY r.created_at DESC
       LIMIT 100`
    ),
    pool.query<SourceRow>('SELECT id, label, enabled, word_count FROM sensitive_sources ORDER BY sort_order, id'),
    pool.query<{ word: string }>('SELECT word FROM sensitive_custom_words ORDER BY created_at DESC LIMIT 200'),
    pool.query<BanRow>(
      `SELECT ip, reason, created_at, expires_at FROM ip_bans
       WHERE expires_at IS NULL OR expires_at > now()
       ORDER BY created_at DESC LIMIT 100`
    ),
    getSetting('readonly', 'false'),
    pool.query<UserRow>(
      `SELECT u.id, u.username, u.is_banned, u.created_at,
              (SELECT count(*)::int FROM topics t WHERE t.user_id = u.id AND NOT t.is_deleted) AS topic_count,
              (SELECT count(*)::int FROM replies r WHERE r.user_id = u.id AND NOT r.is_deleted) AS reply_count
       FROM users u
       ORDER BY u.created_at DESC
       LIMIT 200`
    ),
    pool.query<ReportRow>(
      `SELECT a.id AS attachment_id, a.storage_key, a.user_id AS uploader_id, u.username AS uploader_name,
              a.owner_type, a.owner_id, r.topic_id AS reply_topic_id,
              count(ar.id)::int AS report_count,
              string_agg(DISTINCT ar.reason, '；') AS reasons,
              string_agg(DISTINCT ru.username, '、') AS reporters,
              MAX(ar.created_at) AS last_reported_at,
              a.created_at AS uploaded_at
       FROM attachment_reports ar
       JOIN attachments a ON a.id = ar.attachment_id AND NOT a.is_deleted
       JOIN users u ON u.id = a.user_id
       JOIN users ru ON ru.id = ar.reporter_user_id
       LEFT JOIN replies r ON a.owner_type = 'reply' AND a.owner_id = r.id
       GROUP BY a.id, u.username, r.topic_id
       ORDER BY MAX(ar.created_at) DESC
       LIMIT 100`
    ),
  ]);

  const readOnly = readOnlyRaw === 'true';
  const pendingCount = pendingTopics.rows.length + pendingReplies.rows.length;
  const banItems: BanItem[] = bans.rows.map((b) => ({
    ip: b.ip,
    reason: b.reason,
    created_at: new Date(b.created_at).toISOString(),
    expires_at: b.expires_at ? new Date(b.expires_at).toISOString() : null,
  }));
  const userItems: AdminUserItem[] = usersRes.rows.map((u) => ({
    id: Number(u.id),
    username: u.username,
    createdAt: new Date(u.created_at).toISOString(),
    banned: u.is_banned,
    topicCount: u.topic_count,
    replyCount: u.reply_count,
  }));

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">管理后台</h1>
        <div className="admin-actions">
          <LogoutAllButton />
          <LogoutButton />
        </div>
      </div>

      <div
        className={`notice${readOnly ? ' notice-warn' : ''}`}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
      >
        <span>
          站点状态：<strong>{readOnly ? '只读维护中（已暂停发帖/回复/编辑）' : '正常发帖'}</strong>
        </span>
        <AdminReadonlyToggle readOnly={readOnly} />
      </div>

      <section className="pending-section">
        <h2 className="section-title">
          <IconClock /> 待审核{pendingCount > 0 ? <span className="section-count"> {pendingCount}</span> : null}
        </h2>
        {pendingCount === 0 ? (
          <div className="empty">暂无待审核内容。</div>
        ) : (
          <div style={{ marginTop: 16 }}>
            {pendingTopics.rows.map((t) => (
              <div key={`t${t.id}`} className="pending-item">
                <div className="admin-meta">
                  <span className="badge badge-warn">待审帖</span>
                  <span>{t.category_name}</span>
                  <span>·</span>
                  <span className="author-inline">
                    <AuthorAvatar name={t.author_name} isUser={!!t.user_id} className="avatar-xs" />
                    {t.author_name}
                  </span>
                  {t.author_ip && (
                    <>
                      <span>·</span>
                      <span className="mono">IP {t.author_ip}</span>
                    </>
                  )}
                  <span>·</span>
                  <span className="mono">{formatTime(t.created_at)}</span>
                </div>
                <div className="pending-title">{t.title}</div>
                <div className="pending-body">{t.body}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <AdminPendingActions type="topic" id={Number(t.id)} />
                  {t.author_ip && <AdminIpActions ip={t.author_ip} />}
                </div>
              </div>
            ))}
            {pendingReplies.rows.map((r) => (
              <div key={`r${r.id}`} className="pending-item">
                <div className="admin-meta">
                  <span className="badge badge-warn">待审回复</span>
                  <span className="author-inline">
                    <AuthorAvatar name={r.author_name} isUser={!!r.user_id} className="avatar-xs" />
                    {r.author_name}
                  </span>
                  {r.author_ip && (
                    <>
                      <span>·</span>
                      <span className="mono">IP {r.author_ip}</span>
                    </>
                  )}
                  <span>·</span>
                  <span className="mono">{formatTime(r.created_at)}</span>
                  <span>·</span>
                  <Link href={`/t/${r.topic_id}`}>帖子：{r.topic_title}</Link>
                </div>
                <div className="pending-body">{r.body}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <AdminPendingActions type="reply" id={Number(r.id)} />
                  {r.author_ip && <AdminIpActions ip={r.author_ip} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="audit-section">
        <h2 className="section-title">
          <IconShield /> 图片举报
          {reportsRes.rows.length > 0 ? <span className="section-count"> {reportsRes.rows.length}</span> : null}
        </h2>
        {reportsRes.rows.length === 0 ? (
          <div className="empty">暂无图片举报。</div>
        ) : (
          <div style={{ marginTop: 16 }}>
            {reportsRes.rows.map((rep) => {
              const imgUrl = attachmentUrl(rep.storage_key);
              const link =
                rep.owner_type === 'topic' && rep.owner_id
                  ? `/t/${rep.owner_id}`
                  : rep.owner_type === 'reply' && rep.reply_topic_id && rep.owner_id
                    ? `/t/${rep.reply_topic_id}#reply-${rep.owner_id}`
                    : null;
              return (
                <div key={rep.attachment_id} className="pending-item report-item">
                  <a
                    className="report-thumb-link"
                    href={imgUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="点开查看原图"
                  >
                    <img src={imgUrl} alt="被举报图片" className="admin-report-thumb" loading="lazy" />
                  </a>
                  <div className="report-body">
                    <div className="admin-meta">
                      <span className="badge badge-danger">被举报 {rep.report_count}</span>
                      <span>上传者 {rep.uploader_name}</span>
                      <span>·</span>
                      <span className="mono">{formatTime(rep.last_reported_at)}</span>
                      {link && (
                        <>
                          <span>·</span>
                          <Link href={link}>查看所在内容</Link>
                        </>
                      )}
                    </div>
                    <div className="report-reasons">举报原因：{rep.reasons}</div>
                    <div className="admin-meta">举报人：{rep.reporters}</div>
                    <div style={{ marginTop: 8 }}>
                      <AdminReportActions attachmentId={Number(rep.attachment_id)} uploaderName={rep.uploader_name} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="audit-section">
        <h2 className="section-title">帖子</h2>
        <p className="hint" style={{ marginTop: 10 }}>
          最近 200 个帖子（含已删除）。删除回复请进入帖子详情操作。
        </p>
        {res.rows.length === 0 && <div className="empty">还没有帖子。</div>}
        <div className="admin-list">
          {res.rows.map((t) => (
            <div key={t.id} className={`admin-row${t.is_deleted ? ' is-deleted' : ''}`}>
              <div className="admin-row-main">
                <Link href={`/t/${t.id}`} className="admin-topic-title">
                  {t.title}
                </Link>
                <div className="admin-meta">
                  {t.is_deleted && <span className="badge badge-danger">已删除</span>}
                  {t.is_pinned && <span className="badge badge-pin">置顶</span>}
                  {t.is_locked && <span className="badge">锁定</span>}
                  <span>{t.category_name}</span>
                  <span>·</span>
                  <span className="author-inline">
                    <AuthorAvatar name={t.author_name} isUser={!!t.user_id} className="avatar-xs" />
                    {t.author_name}
                  </span>
                  {t.author_ip && (
                    <>
                      <span>·</span>
                      <span className="mono">IP {t.author_ip}</span>
                    </>
                  )}
                  <span>·</span>
                  <span className="mono">{formatTime(t.created_at)}</span>
                  <span>·</span>
                  <span className="mono">{t.reply_count} 回复</span>
                  <span>·</span>
                  <span className="mono">{t.view_count} 浏览</span>
                </div>
              </div>
              <div className="admin-actions">
                <AdminTopicActions
                  topicId={Number(t.id)}
                  isPinned={t.is_pinned}
                  isLocked={t.is_locked}
                  isDeleted={t.is_deleted}
                />
                {t.author_ip && <AdminIpActions ip={t.author_ip} />}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">用户</h2>
        <p className="hint" style={{ marginTop: 10 }}>
          禁用后该用户所有登录状态失效、无法登录、发帖/回复/编辑；重置密码同样会强制其重新登录。
        </p>
        <div style={{ marginTop: 14 }}>
          <AdminUsers users={userItems} />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">
          <IconBan /> 封禁 IP
        </h2>
        <p className="hint" style={{ marginTop: 10 }}>
          封禁后该 IP 无法发帖、回复、编辑；「清内容」会软删除该 IP 发布的全部帖子与回复。发帖 IP 记录保留 30 天后自动清除。
        </p>
        <AdminBans bans={banItems} />
      </section>

      <section className="audit-section">
        <h2 className="section-title">
          <IconShield /> 敏感词库
        </h2>
        <p className="hint" style={{ marginTop: 10 }}>
          启用中的词库命中后内容进待审；用户名命中直接拒绝。修改立即生效。
        </p>
        <div style={{ marginTop: 14 }}>
          <AdminLexicon sources={sources.rows} customWords={customWords.rows.map((c) => c.word)} />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">
          <IconGear /> 最近管理操作
        </h2>
        {auditRes.rows.length === 0 ? (
          <div className="empty">暂无记录。</div>
        ) : (
          <ul className="audit-list">
            {auditRes.rows.map((a) => (
              <li key={a.id}>
                <span className="mono">{formatTime(a.created_at)}</span>
                <span className="audit-action mono">{a.action}</span>
                <span className="mono">
                  {a.target_type}
                  {a.target_id ? ` #${a.target_id}` : ''}
                  {a.detail ? ` (${a.detail})` : ''}
                </span>
                <span className="mono">IP {a.ip ?? '-'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
