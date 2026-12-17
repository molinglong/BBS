import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { formatTime } from '@/lib/format';
import Pagination from '@/components/Pagination';
import BookmarkButton from '@/components/BookmarkButton';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type BookmarkRow = {
  topic_id: string;
  saved_at: Date;
  title: string;
  author_name: string;
  reply_count: number;
  view_count: number;
  created_at: Date;
  last_reply_at: Date;
  category_name: string;
  category_slug: string;
};

export default async function BookmarksPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  if (!user) redirect('/login');

  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();

  const pool = getPool();
  const countRes = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM topic_bookmarks b JOIN topics t ON t.id = b.topic_id
     WHERE b.user_id = $1 AND NOT t.is_deleted AND NOT t.is_pending`,
    [user.id]
  );
  const total = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages && page > 1) notFound();
  const curPage = Math.min(page, totalPages);

  const rowsRes = await pool.query<BookmarkRow>(
    `SELECT b.topic_id, b.created_at AS saved_at, t.title, t.author_name, t.reply_count, t.view_count,
            t.created_at, t.last_reply_at, c.name AS category_name, c.slug AS category_slug
     FROM topic_bookmarks b
     JOIN topics t ON t.id = b.topic_id
     JOIN categories c ON c.id = t.category_id
     WHERE b.user_id = $1 AND NOT t.is_deleted AND NOT t.is_pending
     ORDER BY b.created_at DESC, b.topic_id DESC
     LIMIT $2 OFFSET $3`,
    [user.id, PAGE_SIZE, (curPage - 1) * PAGE_SIZE]
  );

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href="/account">我的账号</Link>
        <span>/</span>
        <span>我的收藏</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">
          我的收藏 <span className="section-count">{total}</span>
        </h1>
      </div>

      {rowsRes.rows.length === 0 ? (
        <div className="empty">还没有收藏帖子。在帖子页点「收藏」后会出现在这里。</div>
      ) : (
        <ul className="profile-list">
          {rowsRes.rows.map((r) => (
            <li key={r.topic_id} className="profile-row">
              <div className="profile-row-main">
                <div className="profile-row-title">
                  <Link href={`/t/${r.topic_id}`} className="profile-row-link">
                    {r.title}
                  </Link>
                </div>
                <div className="profile-row-meta mono">
                  <Link href={`/c/${r.category_slug}`}>{r.category_name}</Link>
                  <span>·</span>
                  <span>{r.author_name}</span>
                  <span>·</span>
                  <span>{r.reply_count} 回复</span>
                  <span>·</span>
                  <span>{r.view_count} 浏览</span>
                  <span>·</span>
                  <span>发布于 {formatTime(r.created_at)}</span>
                  <span>·</span>
                  <span>收藏于 {formatTime(r.saved_at)}</span>
                </div>
              </div>
              <div className="profile-row-actions">
                <BookmarkButton
                  topicId={Number(r.topic_id)}
                  initialBookmarked
                  loggedIn
                  mode="remove"
                  small
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <Pagination basePath="/account/bookmarks" page={curPage} totalPages={totalPages} />
    </>
  );
}
