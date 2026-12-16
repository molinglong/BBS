import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { canViewFollowLists, normalizeFollowVisibility } from '@/lib/follows';
import FollowUserList, { type FollowUserRow } from '@/components/FollowUserList';
import Pagination from '@/components/Pagination';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type TargetRow = { id: string; username: string; is_banned: boolean; follow_list_visibility: string };
type Row = {
  id: string;
  username: string;
  mutual: boolean;
  viewer_following: boolean;
  viewer_follows_you: boolean;
};

export default async function FollowingPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { username: rawName } = await params;
  let username = rawName;
  try {
    username = decodeURIComponent(rawName);
  } catch {}
  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();

  const pool = getPool();
  const uRes = await pool.query<TargetRow>(
    'SELECT id, username, is_banned, follow_list_visibility FROM users WHERE username_lower = $1',
    [username.toLowerCase()]
  );
  if (uRes.rowCount === 0) notFound();
  const target = uRes.rows[0];
  const uid = Number(target.id);
  const profilePath = `/u/${encodeURIComponent(target.username)}`;

  const cookieStore = await cookies();
  const viewer = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  const viewerId = viewer?.id ?? null;
  const isOwner = viewerId === uid;
  if (target.is_banned && !isOwner) notFound();

  const visibility = normalizeFollowVisibility(target.follow_list_visibility);
  if (!canViewFollowLists(visibility, viewerId, uid)) {
    return (
      <>
        <div className="crumb">
          <Link href="/">首页</Link>
          <span>/</span>
          <Link href={profilePath}>{target.username}</Link>
          <span>/</span>
          <span>关注</span>
        </div>
        <div className="notice">
          {visibility === 'users' ? '登录后才能查看关注列表。' : '该用户没有公开关注列表。'}
        </div>
        {visibility === 'users' && (
          <p style={{ marginTop: 16 }}>
            <Link href="/login" className="btn btn-primary btn-small">
              去登录
            </Link>
          </p>
        )}
      </>
    );
  }

  const countRes = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM follows f JOIN users u ON u.id = f.followee_id
     WHERE f.follower_id = $1 AND NOT u.is_banned`,
    [uid]
  );
  const total = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages && page > 1) notFound();
  const curPage = Math.min(page, totalPages);

  const rowsRes = await pool.query<Row>(
    `SELECT u.id, u.username,
            EXISTS(SELECT 1 FROM follows x WHERE x.follower_id = u.id AND x.followee_id = $1) AS mutual,
            EXISTS(SELECT 1 FROM follows x WHERE x.follower_id = $2::bigint AND x.followee_id = u.id) AS viewer_following,
            EXISTS(SELECT 1 FROM follows x WHERE x.follower_id = u.id AND x.followee_id = $2::bigint) AS viewer_follows_you
     FROM follows f JOIN users u ON u.id = f.followee_id
     WHERE f.follower_id = $1 AND NOT u.is_banned
     ORDER BY f.created_at DESC, u.id DESC
     LIMIT $3 OFFSET $4`,
    [uid, viewerId, PAGE_SIZE, (curPage - 1) * PAGE_SIZE]
  );

  const items: FollowUserRow[] = rowsRes.rows.map((r) => ({
    id: Number(r.id),
    username: r.username,
    mutual: r.mutual,
    viewerFollowing: r.viewer_following,
    viewerFollowsYou: r.viewer_follows_you,
  }));

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href={profilePath}>{target.username}</Link>
        <span>/</span>
        <span>关注</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">
          {target.username} 关注的人 <span className="section-count">{total}</span>
        </h1>
      </div>

      <FollowUserList items={items} viewerId={viewerId} emptyText="还没有关注任何人。" />
      <Pagination basePath={`${profilePath}/following`} page={curPage} totalPages={totalPages} />
    </>
  );
}
