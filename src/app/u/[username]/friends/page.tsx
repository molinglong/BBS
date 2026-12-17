import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { canViewFollowLists, normalizeFollowVisibility } from '@/lib/follows';
import AuthorAvatar from '@/components/AuthorAvatar';
import Pagination from '@/components/Pagination';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type TargetRow = { id: string; username: string; is_banned: boolean; follow_list_visibility: string };
type Row = { id: string; username: string };

export default async function FriendsPage({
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
          <span>好友</span>
        </div>
        <div className="notice">
          {visibility === 'users' ? '登录后才能查看好友列表。' : '该用户没有公开好友列表。'}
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
     FROM follows f1
     JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
     JOIN users u ON u.id = f1.followee_id
     WHERE f1.follower_id = $1 AND NOT u.is_banned`,
    [uid]
  );
  const total = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages && page > 1) notFound();
  const curPage = Math.min(page, totalPages);

  const rowsRes = await pool.query<Row>(
    `SELECT u.id, u.username
     FROM follows f1
     JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
     JOIN users u ON u.id = f1.followee_id
     WHERE f1.follower_id = $1 AND NOT u.is_banned
     ORDER BY f1.created_at DESC, u.id DESC
     LIMIT $2 OFFSET $3`,
    [uid, PAGE_SIZE, (curPage - 1) * PAGE_SIZE]
  );

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href={profilePath}>{target.username}</Link>
        <span>/</span>
        <span>好友</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">
          {target.username} 的好友 <span className="section-count">{total}</span>
        </h1>
      </div>

      {rowsRes.rows.length === 0 ? (
        <div className="empty">还没有好友。</div>
      ) : (
        <ul className="follow-list">
          {rowsRes.rows.map((u) => (
            <li key={u.id} className="follow-row">
              <Link href={`/u/${encodeURIComponent(u.username)}`} className="follow-user">
                <AuthorAvatar name={u.username} isUser className="avatar-sm" />
                <span className="follow-name">{u.username}</span>
                <span className="badge badge-solid">好友</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pagination basePath={`${profilePath}/friends`} page={curPage} totalPages={totalPages} />
    </>
  );
}
