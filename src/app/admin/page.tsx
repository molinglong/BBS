import Link from 'next/link';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { ADMIN_COOKIE, isAdminCookie } from '@/lib/auth';
import { formatTime } from '@/lib/format';
import AdminLogin from '@/components/AdminLogin';
import AdminTopicActions from '@/components/AdminTopicActions';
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

export default async function AdminPage() {
  const cookieStore = await cookies();
  if (!isAdminCookie(cookieStore.get(ADMIN_COOKIE)?.value)) {
    return (
      <>
        <h1 className="page-title">管理后台</h1>
        <AdminLogin />
      </>
    );
  }

  const res = await getPool().query<AdminTopic>(
    `SELECT t.id, t.title, t.author_name, t.is_pinned, t.is_locked, t.is_deleted,
            t.created_at, t.reply_count, t.view_count, c.name AS category_name
     FROM topics t JOIN categories c ON c.id = t.category_id
     ORDER BY t.created_at DESC
     LIMIT 200`
  );

  return (
    <>
      <div className="admin-head">
        <h1 className="page-title">管理后台</h1>
        <LogoutButton />
      </div>
      <p className="hint">最近 200 个帖子（含已删除）。删除回复请进入帖子详情操作。</p>
      {res.rows.length === 0 && <div className="empty">还没有帖子。</div>}
      <div className="admin-list">
        {res.rows.map((t) => (
          <div key={t.id} className={`admin-row${t.is_deleted ? ' is-deleted' : ''}`}>
            <div className="admin-row-main">
              <Link href={`/t/${t.id}`} className="admin-topic-title">
                {t.title}
              </Link>
              <div className="topic-meta">
                {t.is_deleted && <span className="badge badge-danger">已删除</span>}
                {t.is_pinned && <span className="badge badge-pin">置顶</span>}
                {t.is_locked && <span className="badge">锁定</span>}
                <span className="badge badge-cat">{t.category_name}</span>
                <span>{t.author_name}</span>
                <span className="dot">·</span>
                <span>{formatTime(t.created_at)}</span>
                <span className="dot">·</span>
                <span>{t.reply_count} 回复</span>
                <span className="dot">·</span>
                <span>{t.view_count} 浏览</span>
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
    </>
  );
}
