import Link from 'next/link';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { ADMIN_COOKIE, isAdminCookie } from '@/lib/auth';
import { formatTime } from '@/lib/format';
import AdminLogin from '@/components/AdminLogin';
import AdminTopicActions from '@/components/AdminTopicActions';
import AdminPendingActions from '@/components/AdminPendingActions';
import AdminLexicon from '@/components/AdminLexicon';
import LogoutButton from '@/components/LogoutButton';

export const dynamic = 'force-dynamic';

type AdminTopic = {
  id: string;
  title: string;
  author_name: string;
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
  created_at: Date;
};

type PendingTopic = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  created_at: Date;
  category_name: string;
};

type PendingReply = {
  id: string;
  topic_id: string;
  topic_title: string;
  body: string;
  author_name: string;
  created_at: Date;
};

type SourceRow = { id: string; label: string; enabled: boolean; word_count: number };

export default async function AdminPage() {
  const cookieStore = await cookies();
  if (!isAdminCookie(cookieStore.get(ADMIN_COOKIE)?.value)) {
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
  const [res, auditRes, pendingTopics, pendingReplies, sources, customWords] = await Promise.all([
    pool.query<AdminTopic>(
      `SELECT t.id, t.title, t.author_name, t.is_pinned, t.is_locked, t.is_deleted,
              t.created_at, t.reply_count, t.view_count, c.name AS category_name
       FROM topics t JOIN categories c ON c.id = t.category_id
       ORDER BY t.created_at DESC
       LIMIT 200`
    ),
    pool.query<AuditRow>(
      `SELECT id, action, target_type, target_id, ip, created_at
       FROM admin_audit
       ORDER BY id DESC
       LIMIT 50`
    ),
    pool.query<PendingTopic>(
      `SELECT t.id, t.title, t.body, t.author_name, t.created_at, c.name AS category_name
       FROM topics t JOIN categories c ON c.id = t.category_id
       WHERE t.is_pending AND NOT t.is_deleted
       ORDER BY t.created_at DESC
       LIMIT 100`
    ),
    pool.query<PendingReply>(
      `SELECT r.id, r.topic_id, t.title AS topic_title, r.body, r.author_name, r.created_at
       FROM replies r JOIN topics t ON t.id = r.topic_id
       WHERE r.is_pending AND NOT r.is_deleted
       ORDER BY r.created_at DESC
       LIMIT 100`
    ),
    pool.query<SourceRow>('SELECT id, label, enabled, word_count FROM sensitive_sources ORDER BY sort_order, id'),
    pool.query<{ word: string }>('SELECT word FROM sensitive_custom_words ORDER BY created_at DESC LIMIT 200'),
  ]);

  const pendingCount = pendingTopics.rows.length + pendingReplies.rows.length;

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">管理后台</h1>
        <LogoutButton />
      </div>

      <section className="pending-section">
        <h2 className="section-title">
          待审核{pendingCount > 0 ? <span className="section-count"> {pendingCount}</span> : null}
        </h2>
        {pendingCount === 0 ? (
          <div className="empty">暂无待审核内容。</div>
        ) : (
          <div style={{ marginTop: 16 }}>
            {pendingTopics.rows.map((t) => (
              <div key={`t${t.id}`} className="pending-item">
                <div className="admin-meta">
                  <span className="badge badge-pin">待审帖</span>
                  <span>{t.category_name}</span>
                  <span>·</span>
                  <span>{t.author_name}</span>
                  <span>·</span>
                  <span className="mono">{formatTime(t.created_at)}</span>
                </div>
                <div className="pending-title">{t.title}</div>
                <div className="pending-body">{t.body}</div>
                <AdminPendingActions type="topic" id={Number(t.id)} />
              </div>
            ))}
            {pendingReplies.rows.map((r) => (
              <div key={`r${r.id}`} className="pending-item">
                <div className="admin-meta">
                  <span className="badge badge-pin">待审回复</span>
                  <span>{r.author_name}</span>
                  <span>·</span>
                  <span className="mono">{formatTime(r.created_at)}</span>
                  <span>·</span>
                  <Link href={`/t/${r.topic_id}`}>帖子：{r.topic_title}</Link>
                </div>
                <div className="pending-body">{r.body}</div>
                <AdminPendingActions type="reply" id={Number(r.id)} />
              </div>
            ))}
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
                  <span>{t.author_name}</span>
                  <span>·</span>
                  <span className="mono">{formatTime(t.created_at)}</span>
                  <span>·</span>
                  <span className="mono">{t.reply_count} 回复</span>
                  <span>·</span>
                  <span className="mono">{t.view_count} 浏览</span>
                </div>
              </div>
              <AdminTopicActions
                topicId={Number(t.id)}
                isPinned={t.is_pinned}
                isLocked={t.is_locked}
                isDeleted={t.is_deleted}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">敏感词库</h2>
        <p className="hint" style={{ marginTop: 10 }}>
          启用中的词库命中后内容进待审；用户名命中直接拒绝。修改立即生效。
        </p>
        <div style={{ marginTop: 14 }}>
          <AdminLexicon sources={sources.rows} customWords={customWords.rows.map((c) => c.word)} />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">最近管理操作</h2>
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
