import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import './globals.css';
import { IconGear, IconLogin, IconPlus, IconUserPlus } from '@/components/icons';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import { getUnreadNotificationCount } from '@/lib/notifications';
import AuthorAvatar from '@/components/AuthorAvatar';

export const metadata: Metadata = {
  title: 'BBS',
  description: '本地小圈子论坛',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: { capable: true, title: 'BBS' },
};

export const viewport: Viewport = {
  themeColor: '#000000',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  const unread = user ? await getUnreadNotificationCount(user.id) : 0;

  return (
    <html lang="zh-CN">
      <body>
        <header className="site-header">
          <div className="container header-inner">
            <Link href="/" className="brand">
              BBS
            </Link>
            <nav className="nav">
              {user ? (
                <>
                  <Link
                    href={`/u/${encodeURIComponent(user.username)}`}
                    className="nav-auth"
                    title={`${user.username}（我的主页）`}
                  >
                    <AuthorAvatar name={user.username} isUser className="avatar-sm" />
                    <span className="nav-auth-name">{user.username}</span>
                  </Link>
                  <Link href="/notifications" className="nav-link" title="通知中心">
                    通知
                    {unread > 0 && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: 16,
                          height: 16,
                          padding: '0 4px',
                          marginLeft: 4,
                          background: '#000',
                          color: '#fff',
                          fontSize: 10,
                          fontWeight: 700,
                          lineHeight: 1,
                        }}
                      >
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </Link>
                  <Link href="/account/settings" className="nav-gear" title="设置">
                    <IconGear /> <span>设置</span>
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/login" className="nav-link">
                    <IconLogin /> 登录
                  </Link>
                  <Link href="/register" className="nav-link">
                    <IconUserPlus /> 注册
                  </Link>
                </>
              )}
              <Link href="/new" className="btn btn-primary btn-small">
                <IconPlus /> 发新帖
              </Link>
            </nav>
          </div>
        </header>
        <main className="container main">{children}</main>
      </body>
    </html>
  );
}
