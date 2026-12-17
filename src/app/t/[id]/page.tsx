import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { getPool } from '@/db';
import { ADMIN_COOKIE } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSession';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { isReadOnly } from '@/lib/settings';
import { validateId } from '@/lib/validate';
import { formatTime, wasEdited } from '@/lib/format';
import { parseReplyOrder } from '@/lib/sort';
import Pagination from '@/components/Pagination';
import ReplyForm from '@/components/ReplyForm';
import TopicActions from '@/components/TopicActions';
import BookmarkButton from '@/components/BookmarkButton';
import FloorReplies, { type SubReplyItem } from '@/components/FloorReplies';
import ScrollToReplyButton from '@/components/ScrollToReplyButton';
import AuthorAvatar from '@/components/AuthorAvatar';
import RichText from '@/components/RichText';
import LikeButton from '@/components/LikeButton';
import AttachmentGallery from '@/components/AttachmentGallery';
import { getAttachmentMap } from '@/lib/uploads';
import { IconClock, IconLock, IconPin } from '@/components/icons';

export const dynamic = 'force-dynamic';

const REPLIES_PER_PAGE = 20;
const INITIAL_SUB_LIMIT = 3;

type Topic = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  user_id: string | null;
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
  user_id: string | null;
  body: string;
  created_at: Date;
  updated_at: Date;
};

type SubReplyPreviewRow = {
  id: string;
  parent_id: string;
  author_name: string;
  user_id: string | null;
  reply_to_author: string | null;
  body: string;
  created_at: Date;
  total_count: number;
};

export default async function TopicPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; order?: string }>;
}) {
  const { id: idRaw } = await params;
  const sp = await searchParams;
  const topicId = validateId(idRaw);
  if (!topicId) notFound();
  const order = parseReplyOrder(sp.order);

  const pool = getPool();
  const tRes = await pool.query<Topic>(
    `SELECT t.id, t.title, t.body, t.author_name, t.user_id, t.created_at, t.updated_at, t.last_reply_at,
            t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.is_deleted, t.is_pending,
            c.name AS category_name, c.slug AS category_slug
     FROM topics t JOIN categories c ON c.id = t.category_id
     WHERE t.id = $1`,
    [topicId]
  );
  if (tRes.rowCount === 0) notFound();
  const topic = tRes.rows[0];

  const cookieStore = await cookies();
  const hdr = await headers();
  const isAdmin = await isAdminSession(cookieStore.get(ADMIN_COOKIE)?.value, hdr.get('user-agent') ?? '');
  const currentUser = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  const currentUserId = currentUser?.id ?? null;
  if (topic.is_deleted && !isAdmin) notFound();

  if (topic.is_pending && !isAdmin) {
    return (
      <div className="topic-page">
        <div className="crumb">
          <Link href="/">首页</Link>
        </div>
        <div className="notice notice-warn">内容正在审核中，审核通过后可见。</div>
      </div>
    );
  }

  await pool.query('UPDATE topics SET view_count = view_count + 1 WHERE id = $1', [topicId]);

  // 主楼分页仅统计顶层回复 (parent_id IS NULL)
  const countRes = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM replies WHERE topic_id = $1 AND parent_id IS NULL AND NOT is_deleted AND NOT is_pending',
    [topicId]
  );
  const totalTopReplies = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(totalTopReplies / REPLIES_PER_PAGE));
  const requested = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (requested > totalPages && requested > 1) notFound();
  const curPage = Math.min(requested, totalPages);

  const orderSql = order === 'desc' ? 'DESC' : 'ASC';
  const repliesRes = await pool.query<Reply>(
    `SELECT id, author_name, user_id, body, created_at, updated_at
     FROM replies
     WHERE topic_id = $1 AND parent_id IS NULL AND NOT is_deleted AND NOT is_pending
     ORDER BY created_at ${orderSql}, id ${orderSql}
     LIMIT $2 OFFSET $3`,
    [topicId, REPLIES_PER_PAGE, (curPage - 1) * REPLIES_PER_PAGE]
  );
  const replies = repliesRes.rows;

  // 本页主贴 + 主回复的点赞数与当前用户是否已赞
  const pageReplyIds = replies.map((r) => r.id);
  const attMap = await getAttachmentMap(topicId, pageReplyIds.map(Number));
  const topicAtts = attMap.get(`topic:${topicId}`) ?? [];
  const emptyLikedRows: { target_type: string; target_id: string }[] = [];
  const [likeCountsRes, likedRes] = await Promise.all([
    pool.query<{ target_type: string; target_id: string; n: number }>(
      `SELECT target_type, target_id, count(*)::int AS n
       FROM likes
       WHERE (target_type = 'topic' AND target_id = $1)
          OR (target_type = 'reply' AND target_id = ANY($2::bigint[]))
       GROUP BY target_type, target_id`,
      [topicId, pageReplyIds]
    ),
    currentUserId !== null
      ? pool.query<{ target_type: string; target_id: string }>(
          `SELECT target_type, target_id
           FROM likes
           WHERE user_id = $1
             AND ((target_type = 'topic' AND target_id = $2)
               OR (target_type = 'reply' AND target_id = ANY($3::bigint[])))`,
          [currentUserId, topicId, pageReplyIds]
        )
      : Promise.resolve({ rows: emptyLikedRows }),
  ]);
  let topicLikeCount = 0;
  const replyLikeCounts = new Map<string, number>();
  for (const row of likeCountsRes.rows) {
    if (row.target_type === 'topic') topicLikeCount = row.n;
    else replyLikeCounts.set(row.target_id, row.n);
  }
  let topicLiked = false;
  const replyLiked = new Set<string>();
  for (const row of likedRes.rows) {
    if (row.target_type === 'topic') topicLiked = true;
    else replyLiked.add(row.target_id);
  }
  const topicBookmarked =
    currentUserId !== null
      ? ((await pool.query('SELECT 1 FROM topic_bookmarks WHERE user_id = $1 AND topic_id = $2', [currentUserId, topicId])).rowCount ?? 0) > 0
      : false;

  // 一次窗口函数 SQL 批量拉取本页所有主楼的前 3 条子回复与子回复总数
  const subMap = new Map<string, { items: SubReplyItem[]; total: number }>();
  if (replies.length > 0) {
    const parentIds = replies.map((r) => r.id);
    const subRes = await pool.query<SubReplyPreviewRow>(
      `WITH ranked AS (
         SELECT id, parent_id, author_name, user_id, reply_to_author, body, created_at,
                ROW_NUMBER() OVER (PARTITION BY parent_id ORDER BY created_at ASC, id ASC) AS rn,
                COUNT(*) OVER (PARTITION BY parent_id)::int AS total_count
         FROM replies
         WHERE parent_id = ANY($1::bigint[])
           AND NOT is_deleted
           AND NOT is_pending
       )
       SELECT id, parent_id, author_name, user_id, reply_to_author, body, created_at, total_count
       FROM ranked
       WHERE rn <= $2
       ORDER BY parent_id ASC, rn ASC`,
      [parentIds, INITIAL_SUB_LIMIT]
    );
    for (const row of subRes.rows) {
      let bucket = subMap.get(row.parent_id);
      if (!bucket) {
        bucket = { items: [], total: row.total_count };
        subMap.set(row.parent_id, bucket);
      }
      bucket.items.push({
        id: Number(row.id),
        authorName: row.author_name,
        userId: row.user_id === null ? null : Number(row.user_id),
        replyToAuthor: row.reply_to_author,
        body: row.body,
        createdAt: row.created_at.toISOString(),
      });
    }
  }

  const readOnly = await isReadOnly();
  const canReply = !topic.is_locked && !topic.is_deleted && !readOnly;
  const isTopicOwner =
    currentUserId !== null && topic.user_id !== null && Number(topic.user_id) === currentUserId;

  return (
    <div className="topic-page">
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href={`/c/${topic.category_slug}`}>{topic.category_name}</Link>
      </div>

      {topic.is_deleted && <div className="notice notice-danger">此帖已被删除（仅管理员可见）。</div>}
      {topic.is_pending && <div className="notice notice-warn">此帖待审核（访客不可见），可点下方「通过审核」或在管理后台处理。</div>}
      {readOnly && <div className="notice notice-warn">站点维护中，暂时关闭回复。</div>}

      <div className="tb-frame">
        {/* 顶部标题栏 */}
        <header className="tb-title-bar">
          <h1 className="tb-title">
            <span>{topic.title}</span>
            {topic.is_pending && (
              <span className="badge badge-warn">
                <IconClock /> 待审核
              </span>
            )}
            {topic.is_pinned && (
              <span className="badge badge-pin">
                <IconPin /> 置顶
              </span>
            )}
            {topic.is_locked && (
              <span className="badge">
                <IconLock /> 锁定
              </span>
            )}
          </h1>
          <div className="tb-stats mono">
            <span>{topic.view_count + 1} 浏览</span>
            <span>·</span>
            <span>{topic.reply_count} 回复</span>
          </div>
        </header>

        {/* 1楼：主贴 */}
        <article className="tb-floor">
          <div className="tb-author-col">
            {topic.user_id ? (
              <Link
                href={`/u/${encodeURIComponent(topic.author_name)}`}
                className="author-link"
                title={`查看 ${topic.author_name} 的主页`}
              >
                <AuthorAvatar name={topic.author_name} isUser className="tb-avatar is-op" />
              </Link>
            ) : (
              <AuthorAvatar name={topic.author_name} isUser={false} className="tb-avatar is-op" />
            )}
            {topic.user_id ? (
              <Link
                href={`/u/${encodeURIComponent(topic.author_name)}`}
                className="tb-author-name author-link"
                title={`查看 ${topic.author_name} 的主页`}
              >
                {topic.author_name}
              </Link>
            ) : (
              <div className="tb-author-name">{topic.author_name}</div>
            )}
            <span className="badge badge-op">楼主</span>
          </div>
          <div className="tb-content-col">
            <div className="post-body">
              <RichText text={topic.body} />
            </div>
            {topicAtts.length > 0 && <AttachmentGallery items={topicAtts} canReport={currentUser !== null} />}
            <div className="tb-tail">
              {canReply && <ScrollToReplyButton />}
              <LikeButton
                targetType="topic"
                targetId={topicId}
                initialLiked={topicLiked}
                initialCount={topicLikeCount}
                canLike={currentUser !== null}
              />
              <BookmarkButton
                topicId={topicId}
                initialBookmarked={topicBookmarked}
                loggedIn={currentUser !== null}
              />
              <TopicActions
                topicId={topicId}
                title={topic.title}
                body={topic.body}
                attachments={topicAtts}
                createdAt={topic.created_at.toISOString()}
                isAdmin={isAdmin}
                isOwner={isTopicOwner}
                isPinned={topic.is_pinned}
                isLocked={topic.is_locked}
                isPending={topic.is_pending}
                readOnly={readOnly}
                redirectOnDelete
              />
              <div className="tb-tail-meta mono">
                <span>1楼</span>
                <span>·</span>
                <span>{formatTime(topic.created_at)}</span>
                {wasEdited(topic.created_at, topic.updated_at) && <span className="edited-mark">（已编辑）</span>}
              </div>
            </div>
          </div>
        </article>

        {totalTopReplies > 0 && (
          <div className="tb-sort-bar">
            <span className="sort-label">回复排序</span>
            <Link href={`/t/${topicId}`} className={`sort-link${order === 'asc' ? ' is-active' : ''}`}>
              时间正序（默认）
            </Link>
            <Link href={`/t/${topicId}?order=desc`} className={`sort-link${order === 'desc' ? ' is-active' : ''}`}>
              最新在前
            </Link>
          </div>
        )}

        {/* 2楼起：主回复 + B 站式楼中楼 */}
        {replies.map((r, idx) => {
          const pos = (curPage - 1) * REPLIES_PER_PAGE + idx;
          const floor = order === 'desc' ? totalTopReplies - pos + 1 : pos + 2;
          const isOp = r.author_name === topic.author_name;
          const sub = subMap.get(r.id);
          const replyAtts = attMap.get(`reply:${r.id}`) ?? [];
          const isReplyOwner =
            currentUserId !== null && r.user_id !== null && Number(r.user_id) === currentUserId;
          return (
            <article key={r.id} id={`reply-${r.id}`} className="tb-floor">
              <div className="tb-author-col">
                {r.user_id ? (
                  <Link
                    href={`/u/${encodeURIComponent(r.author_name)}`}
                    className="author-link"
                    title={`查看 ${r.author_name} 的主页`}
                  >
                    <AuthorAvatar name={r.author_name} isUser className={`tb-avatar${isOp ? ' is-op' : ''}`} />
                  </Link>
                ) : (
                  <AuthorAvatar
                    name={r.author_name}
                    isUser={false}
                    className={`tb-avatar${isOp ? ' is-op' : ''}`}
                  />
                )}
                {r.user_id ? (
                  <Link
                    href={`/u/${encodeURIComponent(r.author_name)}`}
                    className="tb-author-name author-link"
                    title={`查看 ${r.author_name} 的主页`}
                  >
                    {r.author_name}
                  </Link>
                ) : (
                  <div className="tb-author-name">{r.author_name}</div>
                )}
                {isOp && <span className="badge badge-op">楼主</span>}
              </div>
              <div className="tb-content-col">
                <div className="post-body">
                  <RichText text={r.body} />
                </div>
                {replyAtts.length > 0 && <AttachmentGallery items={replyAtts} canReport={currentUser !== null} />}
                <div>
                  <FloorReplies
                    topicId={topicId}
                    topicAuthor={topic.author_name}
                    replyId={Number(r.id)}
                    floor={floor}
                    authorName={r.author_name}
                    authorIsUser={!!r.user_id}
                    authorIsOwner={isReplyOwner}
                    body={r.body}
                    attachments={replyAtts}
                    createdAtIso={r.created_at.toISOString()}
                    createdAtText={formatTime(r.created_at)}
                    edited={wasEdited(r.created_at, r.updated_at)}
                    isAdmin={isAdmin}
                    canReply={canReply}
                    readOnly={readOnly}
                    currentUsername={currentUser?.username ?? null}
                    currentUserId={currentUserId}
                    likeCount={replyLikeCounts.get(r.id) ?? 0}
                    liked={replyLiked.has(r.id)}
                    canLike={currentUser !== null}
                    initialChildren={sub?.items ?? []}
                    totalChildren={sub?.total ?? 0}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <Pagination
        basePath={`/t/${topicId}`}
        page={curPage}
        totalPages={totalPages}
        params={{ order: order === 'desc' ? 'desc' : undefined }}
      />

      {topic.is_locked ? (
        <div className="notice tb-notice-bottom">帖子已锁定，不能再回复。</div>
      ) : topic.is_deleted ? (
        <div className="notice notice-danger tb-notice-bottom">帖子已删除，不能再回复。</div>
      ) : readOnly ? (
        <div className="notice notice-warn tb-notice-bottom">站点维护中，暂时关闭回复。</div>
      ) : (
        <ReplyForm topicId={topicId} currentUsername={currentUser?.username ?? null} />
      )}
    </div>
  );
}
