import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { formatTime } from '@/lib/format';
import AuthorAvatar from '@/components/AuthorAvatar';
import ClaimGuestPosts from '@/components/ClaimGuestPosts';
import LogoutUserButton from '@/components/LogoutUserButton';

export const dynamic = 'force-dynamic';

type Stats = {
  created_at: Date;
  topic_count: number;
  reply_count: number;
};

export default async function AccountPage() {
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  if (!user) redirect('/login');

  const r = await getPool().query<Stats>(
    `SELECT u.created_at,
            (SELECT count(*)::int FROM topics t WHERE t.user_id = u.id AND NOT t.is_deleted) AS topic_count,
            (SELECT count(*)::int FROM replies r WHERE r.user_id = u.id AND NOT r.is_deleted) AS reply_count
     FROM users u WHERE u.id = $1`,
    [user.id]
  );
  const stats = r.rows[0];

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>我的账号</span>
      </div>

      <div className="account-head">
        <AuthorAvatar name={user.username} isUser />
        <div>
          <h1 className="page-title">{user.username}</h1>
          <p className="hint">
            {stats ? `注册于 ${formatTime(stats.created_at)} · ${stats.topic_count} 帖 · ${stats.reply_count} 回复` : null}
          </p>
        </div>
        <Link href="/account/bookmarks" className="btn btn-ghost btn-small">
          我的收藏
        </Link>
        <Link href="/account/settings" className="btn btn-ghost btn-small">
          设置
        </Link>
        <LogoutUserButton />
      </div>

      <section className="audit-section">
        <h2 className="section-title">认领游客内容</h2>
        <p className="hint" style={{ marginTop: 10 }}>
          匿名发帖时浏览器会保存编辑令牌。登录后可以把这些帖子归到这个账号下，之后就能随时编辑和删除。
        </p>
        <div style={{ marginTop: 14 }}>
          <ClaimGuestPosts />
        </div>
      </section>
    </>
  );
}
