import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { formatTime } from '@/lib/format';
import AuthorAvatar from '@/components/AuthorAvatar';
import Pagination from '@/components/Pagination';
import TopicActions from '@/components/TopicActions';
import ReplyActions from '@/components/ReplyActions';
import FriendButton from '@/components/FriendButton';
import { getFriendCount, getFriendState, type FriendState } from '@/lib/friends';
import { IconMessage } from '@/components/icons';
import { canViewFollowLists, normalizeFollowVisibility } from '@/lib/follows';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type ProfileUser = {
  id: string;
  username: string;
  created_at: Date;
  is_banned: boolean;
  follow_list_visibility: string;
};

type ProfileTopic = {
  id: string;
  title: string;
  body: string;
  created_at: Date;
  reply_count: number;
  view_count: number;
  is_pending: boolean;
  is_deleted: boolean;
  category_name: string;
};

type ProfileReply = {
  id: string;
  topic_id: string;
  body: string;
  created_at: Date;
  is_pending: boolean;
  is_deleted: boolean;
  topic_title: string;
  floor_no: number | null;
};

export default async function UserProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string; page?: string }>;
}) {
  const { username: rawName } = await params;
  let username = rawName;
  try {
    username = decodeURIComponent(rawName);
  } catch {}
  const sp = await searchParams;
  const tab = sp.tab === 'replies' ? 'replies' : 'topics';
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();

  const pool = getPool();
  const uRes = await pool.query<ProfileUser>(
    'SELECT id, username, created_at, is_banned, follow_list_visibility FROM users WHERE username_lower = $1',
    [username.toLowerCase()]
  );
  if (uRes.rowCount === 0) notFound();
  const profile = uRes.rows[0];
  const uid = Number(profile.id);

  const cookieStore = await cookies();
  const viewer = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  const isOwner = !!viewer && viewer.id === uid;
  if (profile.is_banned && !isOwner) notFound();

  const followVisibility = normalizeFollowVisibility(profile.follow_list_visibility);
  const canSeeFollows = canViewFollowLists(followVisibility, viewer?.id ?? null, uid);
  const followCountsRes = await pool.query<{ followers: number; following: number }>(
    `SELECT
       (SELECT count(*)::int FROM follows WHERE followee_id = $1) AS followers,
       (SELECT count(*)::int FROM follows WHERE follower_id = $1) AS following`,
    [uid]
  );
  const followCounts = followCountsRes.rows[0];
  const friendCount = canSeeFollows ? await getFriendCount(uid) : 0;
  let rel: FriendState | null = null;
  if (viewer && !isOwner) {
    rel = await getFriendState(viewer.id, uid);
  }

  const topicVis = isOwner ? '' : 'AND NOT t.is_deleted AND NOT t.is_pending';
  const replyVis = isOwner
    ? ''
    : 'AND NOT r.is_deleted AND NOT r.is_pending AND NOT t.is_deleted AND NOT t.is_pending';

  const countsRes = await pool.query<{ topics: number; replies: number }>(
    `SELECT
       (SELECT count(*)::int FROM topics t WHERE t.user_id = $1 ${topicVis}) AS topics,
       (SELECT count(*)::int FROM replies r JOIN topics t ON t.id = r.topic_id WHERE r.user_id = $1 ${replyVis}) AS replies`,
    [uid]
  );
  const counts = countsRes.rows[0];
  const total = tab === 'topics' ? counts.topics : counts.replies;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();
  const offset = (page - 1) * PAGE_SIZE;

  const profilePath = `/u/${encodeURIComponent(profile.username)}`;

  const topicsRes =
    tab === 'topics'
      ? await pool.query<ProfileTopic>(
          `SELECT t.id, t.title, t.body, t.created_at, t.reply_count, t.view_count, t.is_pending, t.is_deleted,
                  c.name AS category_name
           FROM topics t JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = $1 ${topicVis}
           ORDER BY t.created_at DESC, t.id DESC
           LIMIT $2 OFFSET $3`,
          [uid, PAGE_SIZE, offset]
        )
      : null;

  const repliesRes =
    tab === 'replies'
      ? await pool.query<ProfileReply>(
          `SELECT r.id, r.topic_id, r.body, r.created_at, r.is_pending, r.is_deleted,
                  t.title AS topic_title,
                  CASE WHEN r.parent_id IS NULL THEN (
                    SELECT count(*)::int FROM replies r2
                    WHERE r2.topic_id = r.topic_id AND r2.parent_id IS NULL
                      AND NOT r2.is_deleted AND NOT r2.is_pending
                      AND (r2.created_at, r2.id) <= (r.created_at, r.id)
                  ) ELSE NULL END AS floor_no
           FROM replies r JOIN topics t ON t.id = r.topic_id
           WHERE r.user_id = $1 ${replyVis}
           ORDER BY r.created_at DESC, r.id DESC
           LIMIT $2 OFFSET $3`,
          [uid, PAGE_SIZE, offset]
        )
      : null;

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>{profile.username}</span>
      </div>

      <div className="profile-head">
        <AuthorAvatar name={profile.username} isUser className="avatar-xl" />
        <div className="profile-main">
          <h1 className="page-title">{profile.username}</h1>
          <div className="profile-meta mono">
            <span>加入于 {formatTime(profile.created_at)}</span>
            <span>·</span>
            <span>
              {counts.topics} 帖 · {counts.replies} 回复
            </span>
            {canSeeFollows ? (
              <>
                <span>·</span>
                <span>
                  <Link href={`${profilePath}/following`}>关注 {followCounts.following}</Link>
                </span>
                <span>·</span>
                <span>
                  <Link href={`${profilePath}/followers`}>粉丝 {followCounts.followers}</Link>
                </span>
                <span>·</span>
                <span>
                  <Link href={`${profilePath}/friends`}>好友 {friendCount}</Link>
                </span>
              </>
            ) : followVisibility === 'users' && !viewer ? (
              <>
                <span>·</span>
                <span>关注、粉丝与好友仅登录后可见</span>
              </>
            ) : null}
          </div>
        </div>
        {!isOwner && (
          <div className="profile-actions">
            {viewer && rel ? (
              <>
                <FriendButton username={profile.username} initial={rel} />
                <Link
                  href={`/messages/${encodeURIComponent(profile.username)}`}
                  className="btn btn-small"
                  prefetch={false}
                >
                  <IconMessage /> 发私信
                </Link>
              </>
            ) : (
              <>
                <Link href="/login" className="btn btn-primary btn-small">
                  加好友
                </Link>
                <Link href="/login" className="btn btn-small">
                  登录后发私信
                </Link>
              </>
            )}
          </div>
        )}
      </div>

      {isOwner && (
        <p className="hint profile-note">这是你的主页：待审核和已删除的内容只有你自己能看到；其他人看到的是游客视角。</p>
      )}

      <nav className="content-tabs" aria-label="内容">
        <Link href={profilePath} className={`content-tab${tab === 'topics' ? ' is-active' : ''}`}>
          帖子 <span className="tab-count">{counts.topics}</span>
        </Link>
        <Link
          href={`${profilePath}?tab=replies`}
          className={`content-tab${tab === 'replies' ? ' is-active' : ''}`}
        >
          回复 <span className="tab-count">{counts.replies}</span>
        </Link>
      </nav>

      {tab === 'topics' ? (
        topicsRes && topicsRes.rows.length > 0 ? (
          <ul className="profile-list">
            {topicsRes.rows.map((t) => {
              const hidden = t.is_pending || t.is_deleted;
              return (
                <li key={t.id} className={`profile-row${t.is_deleted ? ' is-muted' : ''}`}>
                  <div className="profile-row-main">
                    <div className="profile-row-title">
                      {isOwner && t.is_deleted && <span className="badge badge-danger">已删除</span>}
                      {isOwner && t.is_pending && !t.is_deleted && <span className="badge badge-warn">待审核</span>}
                      {!hidden && <span className="badge badge-solid">已发布</span>}
                      {t.is_deleted ? (
                        <span className="profile-row-link is-muted">{t.title}</span>
                      ) : (
                        <Link href={`/t/${t.id}`} className="profile-row-link">
                          {t.title}
                        </Link>
                      )}
                    </div>
                    <div className="profile-row-meta mono">
                      <span>{t.category_name}</span>
                      <span>·</span>
                      <span>{formatTime(t.created_at)}</span>
                      <span>·</span>
                      {t.is_deleted ? (
                        <span>管理员可恢复</span>
                      ) : t.is_pending ? (
                        <span>仅自己可见</span>
                      ) : (
                        <>
                          <span>{t.reply_count} 回复</span>
                          <span>·</span>
                          <span>{t.view_count} 浏览</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="profile-row-actions">
                    {!isOwner && (
                      <Link href={`/t/${t.id}`} className="btn btn-ghost btn-small">
                        查看
                      </Link>
                    )}
                    {isOwner && !t.is_deleted && (
                      <TopicActions
                        topicId={Number(t.id)}
                        title={t.title}
                        body={t.body}
                        createdAt={new Date(t.created_at).toISOString()}
                        isAdmin={false}
                        isOwner
                        isPinned={false}
                        isLocked={false}
                        isPending={t.is_pending}
                      />
                    )}
                    {isOwner && t.is_deleted && <span className="restore-note">—</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="empty">还没有发帖。</div>
        )
      ) : repliesRes && repliesRes.rows.length > 0 ? (
        <ul className="profile-list">
          {repliesRes.rows.map((r) => {
            const hidden = r.is_pending || r.is_deleted;
            const replyHref = `/t/${r.topic_id}#reply-${r.id}`;
            return (
              <li key={r.id} className={`profile-row${r.is_deleted ? ' is-muted' : ''}`}>
                <div className="profile-row-main">
                  {isOwner && hidden && (
                    <div className="profile-row-title">
                      {r.is_deleted ? (
                        <span className="badge badge-danger">已删除</span>
                      ) : (
                        <span className="badge badge-warn">待审核</span>
                      )}
                    </div>
                  )}
                  <p className="profile-excerpt">{r.body}</p>
                  <div className="profile-row-meta mono">
                    <span>回复</span>
                    <Link href={replyHref}>《{r.topic_title}》</Link>
                    <span>·</span>
                    <span>{r.floor_no ? `${r.floor_no}楼` : '楼中楼'}</span>
                    <span>·</span>
                    {r.is_deleted ? (
                      <span>管理员可恢复</span>
                    ) : r.is_pending ? (
                      <span>仅自己可见</span>
                    ) : (
                      <span>{formatTime(r.created_at)}</span>
                    )}
                  </div>
                </div>
                <div className="profile-row-actions">
                  {!hidden && (
                    <Link href={replyHref} className="btn btn-ghost btn-small">
                      查看
                    </Link>
                  )}
                  {isOwner && !r.is_deleted && (
                    <ReplyActions
                      replyId={Number(r.id)}
                      body={r.body}
                      createdAt={new Date(r.created_at).toISOString()}
                      isAdmin={false}
                      isOwner
                    />
                  )}
                  {isOwner && r.is_deleted && <span className="restore-note">—</span>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty">还没有回复。</div>
      )}

      <Pagination
        basePath={profilePath}
        page={page}
        totalPages={totalPages}
        params={{ tab: tab === 'replies' ? 'replies' : undefined }}
      />
    </>
  );
}
