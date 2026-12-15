import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { ADMIN_COOKIE, isAdminCookie } from '@/lib/auth';
import { validateId } from '@/lib/validate';
import { formatTime, wasEdited } from '@/lib/format';
import Pagination from '@/components/Pagination';
import ReplyForm from '@/components/ReplyForm';
import TopicActions from '@/components/TopicActions';
import ReplyActions from '@/components/ReplyActions';

export const dynamic = 'force-dynamic';

const REPLIES_PER_PAGE = 50;

type Topic = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  created_at: Date;
  updated_at: Date;
  last_reply_at: Date;
  reply_count: number;
  view_count: number;
  is_pinned: boolean;
  is_locked: boolean;
  is_deleted: boolean;
  is_pending: boolean;
  category_name: string;
  category_slug: string;
};

type Reply = {
  id: string;
  author_name: string;
  body: string;
  created_at: Date;
  updated_at: Date;
};

export default async function TopicPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id: idRaw } = await params;
  const sp = await searchParams;
  const topicId = validateId(idRaw);
  if (!topicId) notFound();

  const pool = getPool();
  const tRes = await pool.query<Topic>(
    `SELECT t.id, t.title, t.body, t.author_name, t.created_at, t.updated_at, t.last_reply_at,
            t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.is_deleted, t.is_pending,
            c.name AS category_name, c.slug AS category_slug
     FROM topics t JOIN categories c ON c.id = t.category_id
     WHERE t.id = $1`,
    [topicId]
  );
  if (tRes.rowCount === 0) notFound();
  const topic = tRes.rows[0];

  const cookieStore = await cookies();
  const isAdmin = isAdminCookie(cookieStore.get(ADMIN_COOKIE)?.value);
  if (topic.is_deleted && !isAdmin) notFound();

  if (topic.is_pending && !isAdmin) {
    return (
      <>
        <div className="crumb">
          <Link href="/">首页</Link>
        </div>
        <div className="notice">内容正在审核中，审核通过后可见。</div>
      </>
    );
  }

  await pool.query('UPDATE topics SET view_count = view_count + 1 WHERE id = $1', [topicId]);

  const countRes = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM replies WHERE topic_id = $1 AND NOT is_deleted AND NOT is_pending',
    [topicId]
  );
  const totalReplies = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(totalReplies / REPLIES_PER_PAGE));
  const requested = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (requested > totalPages && requested > 1) notFound();
  const curPage = Math.min(requested, totalPages);

  const repliesRes = await pool.query<Reply>(
    `SELECT id, author_name, body, created_at, updated_at
     FROM replies
     WHERE topic_id = $1 AND NOT is_deleted AND NOT is_pending
     ORDER BY created_at ASC, id ASC
     LIMIT $2 OFFSET $3`,
    [topicId, REPLIES_PER_PAGE, (curPage - 1) * REPLIES_PER_PAGE]
  );
  const replies = repliesRes.rows;

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href={`/c/${topic.category_slug}`}>{topic.category_name}</Link>
      </div>

      {topic.is_deleted && <div className="notice notice-danger">此帖已被删除（仅管理员可见）。</div>}
      {topic.is_pending && <div className="notice">此帖待审核（访客不可见），可点下方「通过审核」或在管理后台处理。</div>}

      <article className="op">
        <div className="detail-grid">
          <div className="post-aside">
            <div className="post-author-line">
              <span className="post-author">{topic.author_name}</span>
              <span className="badge badge-op">楼主</span>
            </div>
            <div className="post-meta-stack">
              <div>
                {formatTime(topic.created_at)}
                {wasEdited(topic.created_at, topic.updated_at) && <span className="edited-mark">（已编辑）</span>}
              </div>
              <div>
                {topic.view_count + 1} 浏览 · {topic.reply_count} 回复
              </div>
            </div>
          </div>

          <div className="post-content-col">
            <div className="post-tags">
              {topic.is_pinned && <span className="badge badge-pin">置顶</span>}
              {topic.is_locked && <span className="badge">锁定</span>}
              <span>{topic.category_name}</span>
            </div>
            <h1 className="post-title">{topic.title}</h1>
            <div className="post-body">{topic.body}</div>
            <TopicActions
              topicId={topicId}
              title={topic.title}
              body={topic.body}
              isAdmin={isAdmin}
              isPinned={topic.is_pinned}
              isLocked={topic.is_locked}
              isPending={topic.is_pending}
              redirectOnDelete
            />
          </div>
        </div>
      </article>

      <section className="replies">
        <div className="detail-grid replies-head">
          <div className="replies-head-title">
            回复 <span className="section-count">{String(totalReplies).padStart(2, '0')}</span>
          </div>
          <div className="replies-head-sub">按时间正序</div>
        </div>

        {replies.length === 0 && <div className="empty">还没有回复，来抢沙发。</div>}

        {replies.map((r, idx) => {
          const floor = (curPage - 1) * REPLIES_PER_PAGE + idx + 1;
          const isOp = r.author_name === topic.author_name;
          return (
            <div key={r.id} id={`reply-${r.id}`} className="detail-grid reply-item">
              <div className="post-aside">
                <div className="post-author-line">
                  <span className="post-floor">#{String(floor).padStart(2, '0')}</span>
                  <span className="post-author">{r.author_name}</span>
                  {isOp && <span className="badge badge-op">楼主</span>}
                </div>
                <div className="post-meta-stack">
                  {formatTime(r.created_at)}
                  {wasEdited(r.created_at, r.updated_at) && <span className="edited-mark">（已编辑）</span>}
                </div>
              </div>

              <div className="post-content-col">
                <div className="post-body">{r.body}</div>
                <ReplyActions replyId={Number(r.id)} body={r.body} isAdmin={isAdmin} />
              </div>
            </div>
          );
        })}

        <Pagination basePath={`/t/${topicId}`} page={curPage} totalPages={totalPages} />
      </section>

      {topic.is_locked ? (
        <div className="notice">帖子已锁定，不能再回复。</div>
      ) : topic.is_deleted ? (
        <div className="notice">帖子已删除，不能再回复。</div>
      ) : (
        <ReplyForm topicId={topicId} />
      )}
    </>
  );
}
