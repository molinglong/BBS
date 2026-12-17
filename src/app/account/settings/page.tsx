import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { hashToken } from '@/lib/auth';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { formatTime } from '@/lib/format';
import { shortenUA } from '@/lib/ua';
import AuthorAvatar from '@/components/AuthorAvatar';
import PasswordForm from '@/components/PasswordForm';
import PrivacyForm from '@/components/PrivacyForm';
import SessionsList, { type SessionItem } from '@/components/SessionsList';
import LogoutUserButton from '@/components/LogoutUserButton';

export const dynamic = 'force-dynamic';

type SessionRow = {
  id: string;
  token_hash: string;
  ip: string | null;
  user_agent: string | null;
  last_seen: Date;
};

export default async function AccountSettingsPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(USER_COOKIE)?.value;
  const user = await getSessionUser(token);
  if (!user) redirect('/login');

  const currentHash = hashToken(token ?? '');
  const pool = getPool();
  const [r, privRes] = await Promise.all([
    pool.query<SessionRow>(
      `SELECT id, token_hash, ip, user_agent, last_seen
       FROM user_sessions
       WHERE user_id = $1 AND NOT revoked AND expires_at > now()
       ORDER BY last_seen DESC
       LIMIT 20`,
      [user.id]
    ),
    pool.query<{ follow_list_visibility: string; dm_visibility: string }>(
      'SELECT follow_list_visibility, dm_visibility FROM users WHERE id = $1',
      [user.id]
    ),
  ]);
  const sessions: SessionItem[] = r.rows.map((row) => ({
    id: Number(row.id),
    current: row.token_hash === currentHash,
    device: shortenUA(row.user_agent),
    ip: row.ip ?? '未知',
    lastSeen: formatTime(row.last_seen),
  }));
  const followVisibility = privRes.rows[0]?.follow_list_visibility ?? 'public';
  const dmVisibility = privRes.rows[0]?.dm_visibility ?? 'all';

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <Link href="/account">我的账号</Link>
        <span>/</span>
        <span>设置</span>
      </div>

      <div className="account-head">
        <AuthorAvatar name={user.username} isUser />
        <div>
          <h1 className="page-title">设置</h1>
          <p className="hint">{user.username} · 管理密码、隐私、登录设备与退出登录</p>
        </div>
      </div>

      <section className="audit-section">
        <h2 className="section-title">修改密码</h2>
        <div style={{ marginTop: 14 }}>
          <PasswordForm />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">隐私</h2>
        <div style={{ marginTop: 14 }}>
          <PrivacyForm initialVisibility={followVisibility} initialDmVisibility={dmVisibility} />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">登录设备</h2>
        <div style={{ marginTop: 14 }}>
          <SessionsList sessions={sessions} />
        </div>
      </section>

      <section className="audit-section">
        <h2 className="section-title">退出登录</h2>
        <div className="danger-zone">
          <span>退出当前设备上的登录状态。公共设备用完请务必退出。</span>
          <LogoutUserButton />
        </div>
      </section>
    </>
  );
}
